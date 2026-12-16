import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { recordingContext } from "../support.ts"
import { typeReachable } from "../../../../src/native/graphql/reachability/type-reachable.ts"

const yaml = (ref: string) =>
  `graphapi: "1.0"\nqueries:\n  a: { ${ref} }\ncomponents:\n  objects:\n    User:\n      title: User\n      type: object\n      methods:\n        id: { type: ID }\n`

const name = (value: string) => ({ kind: "Name", value })

const named = (value: string) => ({ kind: "NamedType", name: name(value) })

describe("type-reachable", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(typeReachable)
  })

  it("follows fields, arguments, input fields, interfaces, unions, implementations and directive arguments", async () => {
    const text = [
      "type Query { search(filter: FilterInput): Result node: Node }",
      "type Mutation { touch: Int }",
      "input FilterInput { range: RangeInput }",
      "input RangeInput { from: Int }",
      "union Result = Page | Book",
      "type Page { n: Int }",
      "type Book implements Entity { id: ID! }",
      "interface Entity { id: ID! }",
      "interface Node { id: ID! }",
      "interface Named implements Node { id: ID! }",
      "type Person implements Named & Node { id: ID! }",
      "extend type Person { born: Date }",
      "scalar Date",
      "directive @limit(unit: Unit) on FIELD_DEFINITION",
      "enum Unit { SECONDS }",
      "type Orphan { other: Lonely }",
      "type Lonely { id: ID! }",
      "extend type Lonely { x: Int }",
      "scalar Unused",
    ].join("\n")
    expect(await lintWith(typeReachable, text)).toEqual([
      {
        code: "type-reachable",
        message: 'Type "Lonely" cannot be reached from a root type',
        path: "components.objects.Lonely",
        severity: 1,
      },
      {
        code: "type-reachable",
        message: 'Type "Orphan" cannot be reached from a root type',
        path: "components.objects.Orphan",
        severity: 1,
      },
      {
        code: "type-reachable",
        message: 'Type "Unused" cannot be reached from a root type',
        path: "components.scalars.Unused",
        severity: 1,
      },
    ])
  })

  it("does not check a schema without root types", async () => {
    expect(await lintWith(typeReachable, "type User { id: ID }\n")).toEqual([])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(typeReachable, yaml("type: Int"), { file: "api.yaml" })).toEqual([
      {
        code: "type-reachable",
        message: 'Type "User" cannot be reached from a root type',
        path: "components.objects.User",
        severity: 1,
      },
    ])
    expect(await lintWith(typeReachable, yaml('$ref: "#/components/objects/User"'), { file: "api.yaml" })).toEqual([])
  })
})

describe("type-reachable on syntax trees without optional members", () => {
  it("reads fields and directive definitions without arguments", () => {
    const document = {
      kind: "Document",
      definitions: [
        { kind: "DirectiveDefinition", name: name("d"), repeatable: false, locations: [] },
        {
          kind: "ObjectTypeDefinition",
          name: name("Query"),
          fields: [{ kind: "FieldDefinition", name: name("a"), type: named("A") }],
        },
        { kind: "ObjectTypeDefinition", name: name("A") },
        { kind: "ObjectTypeDefinition", name: name("B") },
      ],
    }
    const { ctx, reports } = recordingContext({ document, text: "" })
    typeReachable.rule.paths?.graphapi?.visit?.({ value: {} } as never, ctx)
    expect(reports.map((report) => report.at)).toEqual([["components", "objects", "B"]])
  })
})
