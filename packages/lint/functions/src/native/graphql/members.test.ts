import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `type User {
  id: ID!
  userName: String
}
extend type User { UserAge: Int }
interface Node { id: ID! nodeId: ID }
enum Color { RED red Blue }
extend enum Color { BLUE }
input Choice @oneOf { a: String! b: Int }
type Result @oneOf { data: String! }
type Pair @oneOf { ok: Int error: String }
scalar S @oneOf
type Query { user: User }
`

describe("member rules", () => {
  it("no-typename-prefix: fields of definitions and extensions", async () => {
    expect(await lintGraphql("no-typename-prefix", SDL)).toMatchSnapshot()
    expect(await lintGraphql("no-typename-prefix", SDL, {}, "native")).toMatchSnapshot()
  })

  it("unique-enum-value-names: case-insensitive duplicates per definition or extension", async () => {
    expect(await lintGraphql("unique-enum-value-names", SDL)).toMatchSnapshot()
    expect(await lintGraphql("unique-enum-value-names", SDL, {}, "native")).toMatchSnapshot()
  })

  it("require-nullable-fields-with-oneof and require-type-pattern-with-oneof", async () => {
    expect(await lintGraphql("require-nullable-fields-with-oneof", SDL)).toMatchSnapshot()
    expect(await lintGraphql("require-nullable-fields-with-oneof", SDL, {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("require-type-pattern-with-oneof", SDL)).toMatchSnapshot()
    expect(await lintGraphql("require-type-pattern-with-oneof", SDL, {}, "native")).toMatchSnapshot()
  })

  it("strict-id-in-types: names, types, exceptions and root types", async () => {
    const sdl = `type Query { a: A }
type A { id: ID! }
type B { id: String! }
type C { id: ID! _id: ID! }
type CPayload { x: Int }
type Skip { x: Int }
type D
type E { key: [ID!] }
`
    expect(await lintGraphql("strict-id-in-types", sdl)).toMatchSnapshot()
    const options = {
      acceptedIdNames: ["id", "_id"],
      acceptedIdTypes: ["ID", "UUID"],
      exceptions: { types: ["Skip"], suffixes: ["Payload"] },
    }
    expect(await lintGraphql("strict-id-in-types", sdl, options, "native")).toMatchSnapshot()
  })

  it("rejects invalid options", async () => {
    await expect(lintGraphql("strict-id-in-types", SDL, { acceptedIdNames: "id" })).rejects.toThrow(
      '"strict-id-in-types" options: "acceptedIdNames" must be an array of strings',
    )
    await expect(lintGraphql("strict-id-in-types", SDL, { exceptions: [] })).rejects.toThrow(
      '"exceptions" must be an object',
    )
    await expect(lintGraphql("no-typename-prefix", SDL, { other: 1 })).rejects.toThrow(
      '"no-typename-prefix" options: "other" is not an option of this rule',
    )
  })
})
