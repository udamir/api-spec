// The source facts of a GraphQL document (stage TG): the syntax tree indexed by kind, parents, GraphAPI paths and
// ranges, graphql-js's SDL validation on demand, and the tolerant conversion they survive.

import type { GqlNamed, GqlNode, GraphqlFacts } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { parse, type DocumentNode } from "graphql/index.js"
import { parseGraphql } from "../../../src/parse/graphql/document.ts"
import { astRoots, withoutStubs } from "../../../src/parse/graphql/tolerant.ts"

const factsOf = async (sdl: string): Promise<GraphqlFacts> => {
  const document = await parseGraphql(sdl, "s.graphql")
  const facts = document.adapterFacts?.graphapi
  if (facts === undefined) throw new Error("no facts")
  return facts
}

const named = (facts: GraphqlFacts, kind: string, name: string): GqlNode => {
  const node = facts.nodes(kind).find((item) => (item as GqlNamed).name.value === name)
  if (node === undefined) throw new Error(`no ${kind} ${name}`)
  return node
}

const SDL = `schema { query: Root }
type Root { user(id: ID): User }
type User { id: ID friends(first: Int): [User] }
extend type User { age: Int }
input Filter { term: String }
enum Color { RED }
directive @d(a: Int) on FIELD_DEFINITION
`

describe("GraphQL source facts", () => {
  it("index the nodes by kind with parents and GraphAPI paths", async () => {
    const facts = await factsOf(SDL)
    expect(facts.roots).toEqual({ query: "Root" })
    expect(facts.unknownTypes).toEqual([])
    expect(facts.text).toBe(SDL)
    expect(facts.nodes("ObjectTypeExtension")).toHaveLength(1)
    expect(facts.nodes("Nothing")).toEqual([])
    const user = named(facts, "ObjectTypeDefinition", "User")
    const friends = named(facts, "FieldDefinition", "friends")
    expect(facts.parent(friends)).toBe(user)
    expect(facts.parent(facts.document)).toBeUndefined()
    const paths = [
      named(facts, "FieldDefinition", "user"),
      named(facts, "InputValueDefinition", "id"),
      friends,
      named(facts, "InputValueDefinition", "first"),
      named(facts, "FieldDefinition", "age"),
      named(facts, "InputValueDefinition", "term"),
      named(facts, "EnumValueDefinition", "RED"),
      named(facts, "InputValueDefinition", "a"),
      named(facts, "ObjectTypeDefinition", "Root"),
      facts.nodes("NamedType")[0] as GqlNode,
    ].map((node) => facts.pathOf(node).join("."))
    expect(paths).toEqual([
      "queries.user",
      "queries.user.args.id",
      "components.objects.User.methods.friends",
      "components.objects.User.methods.friends.args.first",
      "components.objects.User.methods.age",
      "components.inputObjects.Filter.properties.term",
      "components.enums.Color.values.RED",
      "components.directives.d.args.a",
      "",
      "",
    ])
  })

  it("find the deepest node at an offset", async () => {
    const facts = await factsOf(SDL)
    expect(facts.nodeAt(SDL.indexOf("friends") + 1)?.kind).toBe("Name")
    expect(facts.nodeAt(SDL.indexOf("(first"))?.kind).toBe("FieldDefinition")
    expect(facts.nodeAt(SDL.length + 5)).toBeUndefined()
    expect(facts.nodeAt(-1)).toBeUndefined()
  })

  it("run graphql-js's SDL rules once each", async () => {
    const facts = await factsOf("type Query { a: Usr }\ntype User { id: ID }")
    const errors = facts.validate("KnownTypeNamesRule")
    expect(errors).toEqual([{ message: 'Unknown type "Usr". Did you mean "User"?', line: 1, column: 17 }])
    expect(facts.validate("KnownTypeNamesRule")).toBe(errors)
    expect(facts.validate("NoSuchRule")).toEqual([])
  })
})

describe("tolerant conversion", () => {
  it("builds a schema that names undefined types and keeps them out of the components", async () => {
    const document = await parseGraphql("type Query { a: Missing b: Query2 c: Mutation }\nscalar Kept", null)
    expect(document.diagnostics).toEqual([])
    expect(document.data).toMatchObject({ components: { scalars: { Kept: {} } } })
    expect(JSON.stringify(document.data)).not.toContain('"Missing":')
    expect(document.adapterFacts?.graphapi?.unknownTypes).toEqual(["Missing", "Query2", "Mutation"])
    const only = await parseGraphql("type Query { a: Missing }", null)
    expect(only.data).not.toHaveProperty("components")
  })

  it("converts a schema with invalid directive arguments without its directive usages", async () => {
    const document = await parseGraphql(
      'type Query { a: Int @deprecated(reason: 0) b: Int @deprecated(reason: "x") }',
      null,
    )
    expect(document.diagnostics).toEqual([])
    expect(JSON.stringify(document.data)).not.toContain("deprecat")
  })

  it("keeps the facts of a schema it cannot convert, with the root types from the syntax tree", async () => {
    const schema = await parseGraphql(
      "type Query { a: Int }\nschema { query: Int }\nextend schema { mutation: M }",
      null,
    )
    expect(schema.diagnostics[0]?.code).toBe("graphapi-build")
    expect(schema.adapterFacts?.graphapi?.roots).toEqual({ query: "Int", mutation: "M" })
    const defaults = astRoots(
      parse("{ a }\nextend schema @x\ntype Query { a: Int }\ntype Mutation { a: Int }\nscalar S"),
    )
    expect([...defaults]).toEqual([
      ["Query", ["query", "queries"]],
      ["Mutation", ["mutation", "mutations"]],
    ])
    // a schema extension built by hand, without operation types
    const extension = {
      kind: "Document",
      definitions: [{ kind: "SchemaExtension", operationTypes: undefined }],
    } as unknown as DocumentNode
    expect(astRoots(extension).size).toBe(0)
    expect(withoutStubs("text", ["A"])).toBe("text")
  })
})
