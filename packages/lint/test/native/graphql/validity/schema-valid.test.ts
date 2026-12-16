import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { schemaValid, wording } from "../../../../src/native/graphql/validity/schema-valid.ts"
import { lintRanges, recordingContext } from "../support.ts"

const name = (value: string) => ({ kind: "Name", value })

const yaml = (ref: string) =>
  `graphapi: "1.0"\nqueries:\n  a: { $ref: "${ref}" }\ncomponents:\n  objects:\n    User:\n      title: User\n      type: object\n      methods:\n        id: { type: ID }\n`

describe("schema-valid", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaValid)
  })

  it("reports the problems of the SDL", async () => {
    const text = "type Query { a: Int }\ntype Query { b: Int }\nenum E { A A }\ntype T { x: Int @nope }\n"
    expect(await lintWith(schemaValid, text)).toEqual([
      { code: "schema-valid", message: 'There can be only one type named "Query"', path: "", severity: 0 },
      {
        code: "schema-valid",
        message: 'Enum value "E.A" can only be defined once',
        path: "components.enums.E.values.A",
        severity: 0,
      },
      {
        code: "schema-valid",
        message: 'Unknown directive "@nope"',
        path: "components.objects.T.methods.x",
        severity: 0,
      },
    ])
  })

  it("reports the problems of the built schema, with or without a node", async () => {
    const text =
      "type Mutation { a: Int }\ninterface I { id: ID! }\ntype T implements I { id: String }\ninput In { self: In! }\n"
    expect(await lintWith(schemaValid, text)).toEqual([
      { code: "schema-valid", message: "Query root type must be provided", path: "", severity: 0 },
      {
        code: "schema-valid",
        message: 'Cannot reference Input Object "In" within itself through a series of non-null fields: "self"',
        path: "components.inputObjects.In.properties.self",
        severity: 0,
      },
      {
        code: "schema-valid",
        message: "Interface field I.id expects type ID! but T.id is type String",
        path: "components.interfaces.I.methods.id",
        severity: 0,
      },
    ])
  })

  it("points at the node the problem names", async () => {
    expect(await lintRanges(schemaValid, "type Query {\n  a: Missing\n}\n")).toEqual([
      {
        message: 'Unknown type "Missing"',
        path: "queries.a",
        range: { start: { line: 1, character: 5 }, end: { line: 1, character: 12 } },
      },
    ])
  })

  it("reports a syntax tree the validation rejects", () => {
    const field = { kind: "FieldDefinition", name: name("a"), type: { kind: "Bogus" } }
    const document = {
      kind: "Document",
      definitions: [{ kind: "ObjectTypeDefinition", name: name("Query"), fields: [field] }],
    }
    const { ctx, reports } = recordingContext({ document, text: "" })
    schemaValid.rule.paths?.graphapi?.visit?.({ value: {} } as never, ctx)
    expect(reports).toEqual([{ message: 'Invalid AST Node: { kind: "Bogus" }' }])
  })

  it("words validation texts as one sentence", () => {
    expect(wording('Unknown type "Usr". Did you mean "User" or "Users"?')).toBe(
      'Unknown type "Usr"; did you mean "User" or "Users"?',
    )
    expect(wording("First line.\n  Second line.")).toBe("First line; second line")
  })

  it("checks GraphAPI documents written as YAML", async () => {
    const results = await lintWith(schemaValid, yaml("#/components/objects/Usr"), { file: "api.yaml" })
    expect(results.filter((result) => result.code === "schema-valid")).toEqual([
      { code: "schema-valid", message: 'Unknown type "Usr"; did you mean "User"?', path: "queries.a", severity: 0 },
    ])
    expect(await lintWith(schemaValid, yaml("#/components/objects/User"), { file: "api.yaml" })).toEqual([])
  })
})
