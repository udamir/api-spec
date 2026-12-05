import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `type Query { b: Int a(z: Int, y: Int): Int }
schema { query: Query }
extend type Query { c: Int }
type Query
interface I { y: Int x: Int }
extend interface I { a: Int }
input In { b: Int a: Int }
enum E { B A }
extend enum E { C }
directive @d(b: Int, a: Int) on FIELD_DEFINITION
type T { createdAt: Int id: ID name: String updatedAt: Int b: Int @d(b: 1, a: 2) }
scalar A
`

describe("alphabetize", () => {
  it("checks the configured members and the definitions", async () => {
    const all = {
      fields: ["ObjectTypeDefinition", "InterfaceTypeDefinition", "InputObjectTypeDefinition"],
      values: true,
      arguments: ["FieldDefinition", "Field", "DirectiveDefinition", "Directive"],
      definitions: true,
    }
    expect(await lintGraphql("alphabetize", SDL, all)).toMatchSnapshot()
    expect(
      await lintGraphql("alphabetize", SDL, { ...all, groups: ["id", "*", "createdAt", "updatedAt"] }, "native"),
    ).toMatchSnapshot()
    expect(
      await lintGraphql("alphabetize", SDL, {
        fields: ["InterfaceTypeDefinition"],
        selections: ["OperationDefinition"],
        variables: true,
      }),
    ).toMatchSnapshot()
  })

  it("rejects invalid options", async () => {
    await expect(lintGraphql("alphabetize", SDL, { fields: ["Other"] })).rejects.toThrow(
      '"fields" must hold ObjectTypeDefinition, InterfaceTypeDefinition, InputObjectTypeDefinition',
    )
    await expect(lintGraphql("alphabetize", SDL, { groups: ["id", "name"] })).rejects.toThrow(
      '"groups" must contain "*"',
    )
  })
})
