import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

describe("no-unreachable-types", () => {
  it("reports what the root types and client directives do not reach", async () => {
    const sdl = `schema { query: Root }
type Root { node: Node user(filter: Filter): User @auth }
interface Node { id: ID }
type Impl implements Node { id: ID other: Other }
interface Sub implements Node { id: ID }
extend type Later implements Node { x: Int }
type Later { y: Int }
type Other { x: Int }
type User { id: ID }
input Filter { e: E }
enum E { A }
type Lost { x: Int }
extend type Lost { y: Int }
scalar Unused
union U = Lost
directive @auth on FIELD_DEFINITION
directive @client(arg: Arg) on FIELD
input Arg { x: Int }
directive @unused on OBJECT
directive @include(if: Boolean!) on FIELD
`
    expect(await lintGraphql("no-unreachable-types", sdl)).toMatchSnapshot()
    expect(await lintGraphql("no-unreachable-types", sdl, {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("no-unreachable-types", "type Query { a: Int }\ntype B { a: Int }")).toMatchSnapshot()
    expect(await lintGraphql("no-unreachable-types", "schema { query: Q mutation: M }\ntype Q { a: Int }")).toEqual([])
  })
})
