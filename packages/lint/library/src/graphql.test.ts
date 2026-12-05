// GraphQL input (design chapter 16 §16.3.2, stage T6): `.graphql` files and SDL text become GraphAPI documents linted on
// the GraphAPI kind tree, with the rules that have no formats (declarative rules on canonical kinds) and the default
// preset.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { cachedPath } from "./input.ts"
import { createLinter, lint } from "./lint.ts"
import { forGraphapi } from "./select.ts"

const SDL = `"""The root"""
type Query {
  "One user"
  user(id: ID!): User
  users: [User!]!
}
type User {
  id: ID!
  name: String
}
enum Color {
  RED
}
`

const RULES = `rules:
  operation-described:
    on: Operation
    then: { property: description, truthy: true }
  type-described:
    on: Type
    then: { property: description, truthy: true }
`

const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-graphql-")))
const schema = join(dir, "schema.graphql")
const config = join(dir, "aspec-lint.yaml")
writeFileSync(schema, SDL)
writeFileSync(config, RULES)

afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Results as `code line:column path`. */
const lines = (
  results: readonly {
    code: string | number
    range: { start: { line: number; character: number } }
    path: readonly (string | number)[]
  }[],
): string[] =>
  results.map((r) => `${r.code} ${r.range.start.line + 1}:${r.range.start.character + 1} ${r.path.join(".")}`)

describe("GraphQL input", () => {
  it("lints a .graphql schema with rules on canonical kinds, at the SDL's places", async () => {
    expect(lines(await lint(schema, { ruleset: config }))).toEqual([
      "operation-described 5:3 queries.users",
      "type-described 7:1 components.objects.User",
      "type-described 11:1 components.enums.Color",
    ])
  })

  it("gives the same results on both engines", async () => {
    const tree = await lint(schema, { ruleset: config, engine: "tree" })
    expect(await lint(schema, { ruleset: config, engine: "auto" })).toEqual(tree)
  })

  it("fails with engine model, which has no GraphAPI model, unless no native rule applies", async () => {
    await expect(lint(schema, { ruleset: config, engine: "model" })).rejects.toThrow(
      `${schema}: GraphAPI documents have no model, so engine "model" cannot run their native rules; use engine "auto" or "tree"`,
    )
    await expect(lint({ text: SDL }, { ruleset: config, engine: "model" })).rejects.toThrow(
      'The document: GraphAPI documents have no model, so engine "model"',
    )
    // the default preset has the GraphQL rules for GraphAPI documents; a ruleset without rules for them runs
    const linter = createLinter({ cwd: tmpdir(), discover: false, engine: "model", ruleset: "spectral:oas" })
    expect(await linter.lint(schema)).toEqual([])
  })

  it("lints SDL text, by its source name or by its first definition", async () => {
    const named = await lint({ text: SDL, source: "api.gql" }, { ruleset: config })
    expect(named.map((r) => r.source)).toEqual(["api.gql", "api.gql", "api.gql"])
    expect(await lint({ text: SDL }, { ruleset: config })).toHaveLength(3)
    expect(await lint({ text: SDL, source: "api.txt" }, { ruleset: config })).toHaveLength(3)
  })

  it("lints with the default preset: the document is recognized, no rule of another format applies", async () => {
    const linter = createLinter({ cwd: tmpdir(), discover: false })
    expect(await linter.lint(schema)).toEqual([])
  })

  it("reports a syntax error as a parser diagnostic", async () => {
    const results = await lint({ text: "type Query {\n  a: \n}\n", source: "bad.graphql" }, { ruleset: config })
    expect(lines(results)).toEqual(["parser 3:1 "])
  })

  it("lints a GraphAPI document written as YAML on the same tree", async () => {
    const yaml = "graphapi: '1.0'\nqueries:\n  a:\n    type: Int\n"
    expect(lines(await lint({ text: yaml, source: "api.yaml" }, { ruleset: config }))).toEqual([
      "operation-described 3:5 queries.a",
    ])
  })

  it("keeps GraphQL schemas out of the result cache", () => {
    expect(cachedPath(schema, {})).toBeUndefined()
    expect(cachedPath(join(dir, "api.yaml"), {})).toBe(join(dir, "api.yaml"))
  })

  it("registers the GraphAPI format once per ruleset", () => {
    const ruleset = {
      rules: {},
      formats: [],
      parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
      locationOverrides: [],
    } as const
    const withFormat = forGraphapi(ruleset)
    expect(withFormat.formats).toHaveLength(1)
    expect(forGraphapi(ruleset)).toBe(withFormat)
    expect(forGraphapi(withFormat)).toBe(withFormat)
  })
})
