import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../graphql.ts"
import { nativeMessage } from "../../../../src/rules/native/graphql/validation.ts"

const SDL = `schema { query: Query query: Query }
schema { mutation: Query }
extend schema { subscription: Query }
type Query { a: Usr @unknown @onlyObject b(x: Int): Int @auth(roles: "x") @tag @tag }
type Query { c: Int }
type T { a: Int a: Int }
extend type T { a: Int }
extend type Missing { x: Int }
extend input T { y: Int }
directive @onlyObject on OBJECT
directive @auth(role: String!) on FIELD_DEFINITION
directive @dup on OBJECT
directive @dup on OBJECT
directive @tag on FIELD_DEFINITION
type U { x: Int @deprecated(why: "x") @deprecated }
`

const RULES = [
  "known-type-names",
  "known-directives",
  "known-argument-names",
  "provided-required-arguments",
  "lone-schema-definition",
  "possible-type-extension",
  "unique-type-names",
  "unique-field-definition-names",
  "unique-operation-types",
  "unique-directive-names",
  "unique-directive-names-per-location",
]

describe("graphql-js validations", () => {
  it("report graphql-js's SDL problems where graphql-eslint locates them", async () => {
    for (const rule of RULES) {
      expect(await lintGraphql(rule, SDL), rule).toMatchSnapshot()
      expect(await lintGraphql(rule, SDL, {}, "native"), rule).toMatchSnapshot()
    }
  })

  it("accepts known-directives' ignoreClientDirectives", async () => {
    expect(await lintGraphql("known-directives", SDL, { ignoreClientDirectives: ["client"] })).toHaveLength(2)
  })

  it("restates the messages of graphql-js's SDL rules natively", () => {
    expect(nativeMessage('Unknown type "Usr". Did you mean "User" or "Users"?')).toBe(
      'Type "Usr" is not defined; did you mean "User" or "Users"',
    )
    expect(nativeMessage('Cannot extend non-object type "T".')).toBe(
      'Type "T" is not a object type and cannot be extended as one',
    )
  })
})
