// graphql-eslint's schema rules on GraphQL input (design chapter 16 §16.6.7, stage TG): the `graphql-eslint:*` presets,
// `aspec:*` presets with the GraphQL rules for GraphAPI documents only, `aspec-lint.yaml` settings in ESLint's shape and
// declarative rules limited to the GraphAPI format; results located at graphql-eslint's ranges, a definition and its
// extensions kept apart.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { createLinter, lint } from "../../src/linter/lint.ts"

const SDL = `type Query {
  user_(id: ID!): User
}
type User { id: ID! name: Usr }
type Lost { id: ID! }
extend type Lost { x: Int }
`

const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-graphql-rules-")))
const schema = join(dir, "schema.graphql")
const openapi = join(dir, "openapi.yaml")
writeFileSync(schema, SDL)
writeFileSync(openapi, 'openapi: 3.1.0\ninfo: { title: t, version: "1" }\npaths: {}\n')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = (
  results: readonly { code: string | number; message: string; range: { start: { line: number; character: number } } }[],
): string[] =>
  results.map(
    (r) => `${String(r.code)} ${String(r.range.start.line + 1)}:${String(r.range.start.character + 1)} ${r.message}`,
  )

const config = (name: string, text: string): string => {
  const sub = join(dir, name)
  mkdirSync(sub)
  const file = join(sub, "aspec-lint.yaml")
  writeFileSync(file, text)
  return file
}

describe("GraphQL rules", () => {
  it("run graphql-eslint's presets with its ids and messages", async () => {
    expect(lines(await lint(schema, { ruleset: "graphql-eslint:schema-recommended" }))).toMatchSnapshot()
    expect(await lint(schema, { ruleset: "graphql-eslint:flat/schema-recommended" })).toEqual(
      await lint(schema, { ruleset: "graphql-eslint:schema-recommended" }),
    )
  })

  it("keep a definition's and its extension's results apart", async () => {
    const results = await lint(schema, { ruleset: "graphql-eslint:schema-all" })
    expect(lines(results.filter((r) => r.code === "@graphql-eslint/no-unreachable-types"))).toEqual([
      "@graphql-eslint/no-unreachable-types 5:6 Object type `Lost` is unreachable.",
      "@graphql-eslint/no-unreachable-types 6:13 Object type `Lost` is unreachable.",
    ])
  })

  it("join aspec's presets for GraphAPI documents: spec-level rules in aspec:recommended", async () => {
    expect(lines(await lint(schema, { ruleset: "aspec:recommended" }))).toEqual([
      'known-type-names 4:27 Type "Usr" is not defined; did you mean "User"',
    ])
    const linter = createLinter({ cwd: dir, discover: false })
    expect(lines(await linter.lint(schema))).toEqual([
      'known-type-names 4:27 Type "Usr" is not defined; did you mean "User"',
    ])
    expect(linter.rules().some((rule) => rule.name === "known-type-names")).toBe(true)
  })

  it("leave aspec's presets for other documents without them", async () => {
    const linter = createLinter({ cwd: dir, discover: false, ruleset: "aspec:recommended" })
    await linter.lint(openapi)
    expect(linter.rules().some((rule) => rule.name === "known-type-names")).toBe(false)
  })

  it("take ESLint's setting shape and options of a preset's rules in aspec-lint.yaml", async () => {
    const file = config(
      "eslint-shape",
      'extends: ["graphql-eslint:schema-recommended"]\nrules:\n  "@graphql-eslint/naming-convention": ["error", { "FieldDefinition": "camelCase", "allowTrailingUnderscore": true }]\n  "@graphql-eslint/require-description": "off"\n  "@graphql-eslint/strict-id-in-types": [0]\n',
    )
    expect(lines(await lint(schema, { ruleset: file }))).toMatchSnapshot()
  })

  it("reject naming-convention selectors outside the certified subset at load", async () => {
    const file = config(
      "selector",
      'rules:\n  "@graphql-eslint/naming-convention": ["error", { "FieldDefinition > Name": "camelCase" }]\n',
    )
    await expect(lint(schema, { ruleset: file })).rejects.toThrow(
      'the selector "FieldDefinition > Name" is not supported',
    )
  })

  it("run declarative rules limited to the GraphAPI format", async () => {
    const file = config(
      "declarative",
      "rules:\n  type-described:\n    on: Type\n    formats: [graphapi]\n    then: { property: description, truthy: true }\n",
    )
    expect(lines(await lint(schema, { ruleset: file })).map((line) => line.split(" ")[1])).toEqual(["4:1", "5:1"])
    expect(await lint(openapi, { ruleset: file })).toEqual([])
  })
})
