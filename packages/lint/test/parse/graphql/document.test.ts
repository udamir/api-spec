import type { JsonPath } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { isGraphqlSource, looksLikeSdl, parseGraphql } from "../../../src/parse/graphql/document.ts"

const SDL = `"""The schema"""
schema @link(url: "x") { query: Root mutation: Mutation }
directive @link(url: String) repeatable on SCHEMA
"""The root"""
type Root {
  "a user"
  user(id: ID! = "1" @deprecated(reason: "old")): User @deprecated(reason: "x")
  users: [User!]!
}
type Mutation { add(input: UserInput!): User }
"User doc"
type User implements Node { id: ID! posts: [[Post]] }
interface Node { id: ID! }
type Post { id: ID! }
input UserInput { name: String = "x" }
enum Color { RED GREEN @deprecated }
union Item = User | Post
scalar Date
extend type User { age: Int }
extend type Root { count: Int }
`

/** The 1-based line a path is located at (closest), or undefined. */
const lineOf = async (path: JsonPath, closest = false): Promise<number | undefined> => {
  const document = await parseGraphql(SDL, "schema.graphql")
  const location = document.locate(path, closest)
  return location === undefined ? undefined : location.range.start.line + 1
}

describe("parseGraphql", () => {
  it("builds the GraphAPI document of an SDL schema", async () => {
    const document = await parseGraphql(SDL, "schema.graphql")
    expect(document).toMatchObject({
      graphql: true,
      source: "schema.graphql",
      diagnostics: [],
      index: { hasRefs: true },
    })
    expect(document.data).toMatchObject({
      graphapi: "1.0",
      queries: { user: { $ref: "#/components/objects/User" } },
      components: { objects: { User: { methods: { age: { type: "Int" } } } } },
    })
  })

  it("locates types, members, descriptions, directives and type references", async () => {
    expect(await lineOf([])).toBe(1)
    expect(await lineOf(["description"])).toBe(1)
    expect(await lineOf(["directives", 0])).toBe(2)
    expect(await lineOf(["rootTypes", "query"])).toBe(4)
    expect(await lineOf(["rootTypes", "query", "description"])).toBe(4)
    expect(await lineOf(["queries", "user"])).toBe(6)
    expect(await lineOf(["queries", "user", "description"])).toBe(6)
    expect(await lineOf(["queries", "user", "deprecation"])).toBe(7)
    expect(await lineOf(["queries", "user", "directives", 0])).toBe(7)
    expect(await lineOf(["queries", "user", "$ref"])).toBe(7)
    expect(await lineOf(["queries", "user", "args", "id"])).toBe(7)
    expect(await lineOf(["queries", "user", "args", "id", "default"])).toBe(7)
    expect(await lineOf(["queries", "users", "type"])).toBe(8)
    expect(await lineOf(["queries", "users", "items", "$ref"])).toBe(8)
    expect(await lineOf(["queries", "count"])).toBe(20)
    expect(await lineOf(["mutations", "add", "args", "input", "$ref"])).toBe(10)
    expect(await lineOf(["components", "objects", "User"])).toBe(11)
    expect(await lineOf(["components", "objects", "User", "interfaces", 0])).toBe(12)
    expect(await lineOf(["components", "objects", "User", "methods", "posts", "items", "items", "$ref"])).toBe(12)
    expect(await lineOf(["components", "objects", "User", "methods", "age"])).toBe(19)
    expect(await lineOf(["components", "interfaces", "Node", "methods", "id"])).toBe(13)
    expect(await lineOf(["components", "inputObjects", "UserInput", "properties", "name", "default"])).toBe(15)
    expect(await lineOf(["components", "enums", "Color", "values", "GREEN", "deprecation"])).toBe(16)
    expect(await lineOf(["components", "unions", "Item", "oneOf", 1])).toBe(17)
    expect(await lineOf(["components", "scalars", "Date"])).toBe(18)
    expect(await lineOf(["components", "directives", "link", "args", "url"])).toBe(3)
  })

  it("finds the closest located position only when asked", async () => {
    expect(await lineOf(["components", "objects", "User", "title"])).toBeUndefined()
    expect(await lineOf(["components", "objects", "User", "title"], true)).toBe(11)
    expect(await lineOf(["components", "directives", "deprecated", "args"], true)).toBe(1)
  })

  it("reports a syntax error as a parser diagnostic of an empty GraphAPI document", async () => {
    const document = await parseGraphql("type Query {\n  a: \n}\n", "bad.graphql")
    expect(document.data).toEqual({ graphapi: "1.0" })
    expect(document.diagnostics).toEqual([
      {
        code: "parser",
        message: 'Syntax Error: Expected Name, found "}".',
        path: [],
        severity: 0,
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
        source: "bad.graphql",
      },
    ])
    expect(document.locate([], true)).toBeUndefined()
  })

  it("reports a schema gqlapi cannot build as a graphapi-build diagnostic", async () => {
    const document = await parseGraphql("type Query { a: Int }\nschema { query: Int }", null)
    expect(document.index.hasRefs).toBe(false)
    expect(document.diagnostics).toEqual([
      {
        code: "graphapi-build",
        message: "type.getInterfaces is not a function",
        path: [],
        severity: 0,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    ])
  })
})

describe("GraphQL input detection", () => {
  it("names GraphQL schema files by extension", () => {
    expect(isGraphqlSource("a/schema.graphql")).toBe(true)
    expect(isGraphqlSource("A.GQL")).toBe(true)
    expect(isGraphqlSource("s.graphqls")).toBe(true)
    expect(isGraphqlSource("schema.yaml")).toBe(false)
    expect(isGraphqlSource(null)).toBe(false)
  })

  it("tells SDL text from JSON and YAML", () => {
    expect(looksLikeSdl("type Query { a: Int }")).toBe(true)
    expect(looksLikeSdl('# comment\n"""Doc"""\nschema { query: Q }')).toBe(true)
    expect(looksLikeSdl('"Doc" extend type Q { a: Int }')).toBe(true)
    expect(looksLikeSdl("type: object\n")).toBe(false)
    expect(looksLikeSdl('{ "type": "object" }')).toBe(false)
    expect(looksLikeSdl("openapi: 3.1.0\n")).toBe(false)
  })
})

describe("parseGraphql diagnostics without and with a source", () => {
  it("leaves the source out when there is none, and names it when there is", async () => {
    expect((await parseGraphql("type {", null)).diagnostics[0]).not.toHaveProperty("source")
    expect((await parseGraphql("schema { query: Int }", "x.graphql")).diagnostics[0]).toMatchObject({
      source: "x.graphql",
    })
  })
})
