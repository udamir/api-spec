import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { rootTypesNamed } from "../../../../src/native/graphql/naming/root-types-named.ts"
import { lintRanges, recordingContext } from "../support.ts"

const yaml = (name: string) => `graphapi: "1.0"\nqueryTypeName: ${name}\nqueries:\n  a: { type: Int }\n`

describe("root-types-named", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rootTypesNamed)
  })

  it("checks the operation types of schema definitions and extensions", async () => {
    const text = [
      "schema { query: Query mutation: Write }",
      "extend schema { subscription: Events }",
      "extend schema @tag",
      "directive @tag on SCHEMA",
      "type Query { a: Int }",
      "type Write { b: Int }",
      "type Events { c: Int }",
    ].join("\n")
    expect(await lintWith(rootTypesNamed, text)).toEqual([
      {
        code: "root-types-named",
        message: 'Root mutation type is named "Write" instead of "Mutation"',
        path: "",
        severity: 1,
      },
      {
        code: "root-types-named",
        message: 'Root subscription type is named "Events" instead of "Subscription"',
        path: "",
        severity: 1,
      },
    ])
  })

  it("points at the type name in the schema definition", async () => {
    expect(await lintRanges(rootTypesNamed, "schema {\n  query: Root\n}\ntype Root { a: Int }\n")).toEqual([
      {
        message: 'Root query type is named "Root" instead of "Query"',
        path: "",
        range: { start: { line: 1, character: 9 }, end: { line: 1, character: 13 } },
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(rootTypesNamed, yaml("Root"), { file: "api.yaml" })).toEqual([
      {
        code: "root-types-named",
        message: 'Root query type is named "Root" instead of "Query"',
        path: "",
        severity: 1,
      },
    ])
    expect(await lintWith(rootTypesNamed, yaml("Query"), { file: "api.yaml" })).toEqual([])
  })
})

describe("root-types-named on syntax trees without optional members", () => {
  it("reads a schema extension without operation types", () => {
    const document = { kind: "Document", definitions: [{ kind: "SchemaExtension" }] }
    const { ctx, reports } = recordingContext({ document, text: "" })
    rootTypesNamed.rule.paths?.graphapi?.visit?.({ value: {} } as never, ctx)
    expect(reports).toEqual([])
  })
})
