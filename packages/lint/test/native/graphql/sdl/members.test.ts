import { describe, expect, it } from "vite-plus/test"
import type { GqlDocument } from "../../../../src/core/index.ts"
import { argumentEntries, enumValueEntries, fieldEntries } from "../../../../src/native/graphql/sdl/members.ts"
import { viewOf } from "../../../../src/native/graphql/sdl/schema.ts"
import { viewOfText } from "../support.ts"

const SDL = [
  "schema { query: Query }",
  "type Query { user(id: ID!, active: Boolean): User }",
  "directive @cache(maxAge: Int) on FIELD_DEFINITION",
  "type User { id: ID! friends(first: Int): [User] }",
  "extend type User { name: String }",
  "input UserInput { name: String }",
  "enum Role { ADMIN }",
  "extend enum Role { USER }",
  "scalar Date",
].join("\n")

const name = (value: string) => ({ kind: "Name", value })

describe("schema members", () => {
  it("list types, fields, arguments and enum values in document order", () => {
    const view = viewOfText(SDL)
    expect(view.entries.map((entry) => `${entry.node.kind} ${entry.type.name}`)).toEqual([
      "ObjectTypeDefinition Query",
      "ObjectTypeDefinition User",
      "ObjectTypeExtension User",
      "InputObjectTypeDefinition UserInput",
      "EnumTypeDefinition Role",
      "EnumTypeExtension Role",
      "ScalarTypeDefinition Date",
    ])
    expect(fieldEntries(view).map((entry) => `${entry.label} ${String(entry.input)}`)).toEqual([
      "Query.user false",
      "User.id false",
      "User.friends false",
      "User.name false",
      "UserInput.name true",
    ])
    expect(argumentEntries(view).map((entry) => `${entry.owner} ${entry.node.name.value}`)).toEqual([
      "Query.user id",
      "Query.user active",
      "@cache maxAge",
      "User.friends first",
    ])
    expect(enumValueEntries(view).map((entry) => `${entry.type.name}.${entry.node.name.value}`)).toEqual([
      "Role.ADMIN",
      "Role.USER",
    ])
  })

  it("read syntax trees without optional members", () => {
    const document = {
      kind: "Document",
      definitions: [
        { kind: "DirectiveDefinition", name: name("d"), repeatable: false, locations: [] },
        { kind: "ObjectTypeDefinition", name: name("Query") },
        { kind: "ObjectTypeExtension", name: name("Query"), fields: [{ kind: "FieldDefinition", name: name("a") }] },
      ],
    } as unknown as GqlDocument
    const view = viewOf(document, undefined)
    expect(argumentEntries(view)).toEqual([])
    expect(fieldEntries(view).map((entry) => entry.label)).toEqual(["Query.a"])
    expect(enumValueEntries(view)).toEqual([])
  })
})
