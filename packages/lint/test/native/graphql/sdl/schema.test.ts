import { describe, expect, it } from "vite-plus/test"
import type { GqlDocument, GqlNode, GqlType } from "../../../../src/core/index.ts"
import {
  argumentsOf,
  namedTypeOf,
  reportAt,
  schemaOf,
  viewOf,
  type SchemaView,
} from "../../../../src/native/graphql/sdl/schema.ts"
import { recordingContext, viewOfText } from "../support.ts"

const SDL = `schema { query: Root mutation: Root }
extend schema @tag
type Root { user(id: ID!): User }
extend type Root { count: Int }
type User { id: ID! role: Role }
extend type User { name: String }
enum Role { ADMIN }
input UserInput { name: String }
scalar Date
union Thing = User
directive @tag(name: String) on FIELD_DEFINITION | SCHEMA
`

/** Every node of a syntax tree that is not a name, in document order. */
const nodesOf = (node: unknown, out: GqlNode[] = []): GqlNode[] => {
  if (Array.isArray(node)) for (const item of node) nodesOf(item, out)
  else if (typeof node === "object" && node !== null && "kind" in node) {
    const value = node as GqlNode
    if (value.kind !== "Name") out.push(value)
    for (const [key, child] of Object.entries(node)) if (key !== "loc") nodesOf(child, out)
  }
  return out
}

/** `Kind name path` of every node with a name, and `Kind path` of the others. */
const describePaths = (view: SchemaView): string[] =>
  nodesOf(view.document.definitions).map((node) => {
    const name: unknown = Reflect.get(node, "name")
    const label = typeof name === "object" && name !== null ? ` ${String(Reflect.get(name, "value"))}` : ""
    return `${node.kind}${label} ${view.pathOf(node).join("/")}`
  })

const nameNode = (value: string) => ({ kind: "Name", value })

const BARE: GqlDocument = {
  kind: "Document",
  definitions: [
    { kind: "SchemaExtension" },
    { kind: "DirectiveDefinition", name: nameNode("d"), repeatable: false, locations: [] } as GqlNode,
    {
      kind: "ObjectTypeDefinition",
      name: nameNode("Query"),
      fields: [{ kind: "FieldDefinition", name: nameNode("a") }],
    } as GqlNode,
  ],
}

describe("schema view", () => {
  it("groups types, keeps definitions and extensions apart, and finds the root types", () => {
    const view = viewOfText(SDL)
    expect([...view.types.keys()]).toEqual(["Root", "User", "Role", "UserInput", "Date", "Thing"])
    const user = view.types.get("User")
    expect([user?.group, user?.definitions.length, user?.extensions.length]).toEqual(["objects", 1, 1])
    expect(view.roots).toEqual({ query: "Root", mutation: "Root" })
    expect(view.types.get("Root")?.root).toBe("query")
    expect(view.directives.map((node) => node.name.value)).toEqual(["tag"])
  })

  it("uses the default root names without a schema definition", () => {
    const view = viewOfText("type Query { a: Int }\ntype Subscription { b: Int }\n")
    expect(view.roots).toEqual({ query: "Query", subscription: "Subscription" })
  })

  it("keeps the first root type of an operation", () => {
    const view = viewOfText("schema { query: A }\nextend schema { query: B }\ntype A { a: Int }\ntype B { b: Int }\n")
    expect(view.roots).toEqual({ query: "A" })
  })

  it("gives every node its GraphAPI path", () => {
    expect(describePaths(viewOfText(SDL))).toEqual([
      "SchemaDefinition ",
      "OperationTypeDefinition ",
      "NamedType Root ",
      "OperationTypeDefinition ",
      "NamedType Root ",
      "SchemaExtension ",
      "Directive tag ",
      "ObjectTypeDefinition Root ",
      "FieldDefinition user queries/user",
      "InputValueDefinition id queries/user/args/id",
      "NonNullType queries/user/args/id",
      "NamedType ID queries/user/args/id",
      "NamedType User queries/user",
      "ObjectTypeExtension Root ",
      "FieldDefinition count queries/count",
      "NamedType Int queries/count",
      "ObjectTypeDefinition User components/objects/User",
      "FieldDefinition id components/objects/User/methods/id",
      "NonNullType components/objects/User/methods/id",
      "NamedType ID components/objects/User/methods/id",
      "FieldDefinition role components/objects/User/methods/role",
      "NamedType Role components/objects/User/methods/role",
      "ObjectTypeExtension User components/objects/User",
      "FieldDefinition name components/objects/User/methods/name",
      "NamedType String components/objects/User/methods/name",
      "EnumTypeDefinition Role components/enums/Role",
      "EnumValueDefinition ADMIN components/enums/Role/values/ADMIN",
      "InputObjectTypeDefinition UserInput components/inputObjects/UserInput",
      "InputValueDefinition name components/inputObjects/UserInput/properties/name",
      "NamedType String components/inputObjects/UserInput/properties/name",
      "ScalarTypeDefinition Date components/scalars/Date",
      "UnionTypeDefinition Thing components/unions/Thing",
      "NamedType User components/unions/Thing",
      "DirectiveDefinition tag components/directives/tag",
      "InputValueDefinition name components/directives/tag/args/name",
      "NamedType String components/directives/tag/args/name",
    ])
    expect(viewOfText(SDL).pathOf({ kind: "Name" })).toEqual([])
  })

  it("locates nodes at their name tokens, else at the node", () => {
    const view = viewOfText("type Query {\n  user: User\n}\nschema { query: Query }\n")
    const [type, schema] = view.document.definitions
    expect(type && view.rangeOf(type)).toEqual({ start: { line: 0, character: 5 }, end: { line: 0, character: 10 } })
    expect(schema && view.rangeOf(schema)).toEqual({
      start: { line: 3, character: 0 },
      end: { line: 3, character: 23 },
    })
    expect(viewOf(view.document, undefined).rangeOf(view.document)).toBeUndefined()
    expect(view.rangeOf({ kind: "Name" })).toBeUndefined()
  })

  it("reads type references through lists and non-null markers", () => {
    const named: GqlType = { kind: "NamedType", name: { kind: "Name", value: "User" } }
    const wrapped: GqlType = { kind: "NonNullType", type: { kind: "ListType", type: named } }
    expect(namedTypeOf(wrapped)).toBe("User")
  })

  it("reads the arguments of fields, not of input fields", () => {
    const view = viewOfText("type Query { a(x: Int): Int }\ninput In { b: Int }\n")
    const fields = view.document.definitions.flatMap((node) => {
      const list: unknown = Reflect.get(node, "fields")
      return Array.isArray(list) ? (list as Parameters<typeof argumentsOf>[0][]) : []
    })
    expect(fields.map((field) => argumentsOf(field)?.length)).toEqual([1, undefined])
  })

  it("reads syntax trees without optional members", () => {
    const view = viewOf(BARE, "")
    expect(view.roots).toEqual({})
    expect(view.directives.length).toBe(1)
    expect(describePaths(view)).toEqual([
      "SchemaExtension ",
      "DirectiveDefinition d components/directives/d",
      "ObjectTypeDefinition Query components/objects/Query",
      "FieldDefinition a components/objects/Query/methods/a",
    ])
  })
})

describe("schemaOf", () => {
  it("reads the syntax tree of the adapter's facts, once per document", () => {
    const view = viewOfText("type Query { a: Int }")
    const { ctx } = recordingContext({ document: view.document, text: "type Query { a: Int }" })
    const first = schemaOf({}, ctx)
    expect(first?.types.has("Query")).toBe(true)
    expect(schemaOf({}, ctx)).toBe(first)
  })

  it("prints a GraphAPI document written as data", () => {
    const { ctx } = recordingContext()
    const data = { graphapi: "1.0", queries: { a: { type: "Int" } } }
    const view = schemaOf(data, ctx)
    expect([...(view?.types.keys() ?? [])]).toEqual(["Query"])
    expect(view?.rangeOf(view.document)).toBeUndefined()
    expect(schemaOf(data, ctx)).toBe(view)
  })

  it("has no schema for empty, unprintable or non-object documents", () => {
    const { ctx } = recordingContext()
    expect(schemaOf({ graphapi: "1.0" }, ctx)).toBeUndefined()
    expect(schemaOf({ graphapi: "1.0", components: { objects: { A: 5 } } }, ctx)).toBeUndefined()
    expect(schemaOf({ graphapi: "1.0", queries: { "a b": { type: "Int" } } }, ctx)).toBeUndefined()
    expect(schemaOf("text", ctx)).toBeUndefined()
  })
})

describe("reportAt", () => {
  it("reports at the node's path, with its range when the text is known", () => {
    const view = viewOfText("type Query { a: Int }")
    const { ctx, reports } = recordingContext()
    for (const node of view.document.definitions) {
      reportAt(ctx, view, node, "m")
      reportAt(ctx, viewOf(view.document, undefined), node, "n")
    }
    expect(reports).toEqual([
      { message: "m", at: [], range: { start: { line: 0, character: 5 }, end: { line: 0, character: 10 } } },
      { message: "n", at: [] },
    ])
  })
})
