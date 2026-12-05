import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `type Query {
  users(first: Int, after: String, last: Int, before: String): UserConnection
  posts(first: Float!, after: Cursor!, last: [Int], before: Query): PostConnection
  forward(first: Int, after: String): UserConnection
  none: UserConnection
  onlyFirst(first: Int, after: String, last: Int): UserConnection
  backOnly(after: String, last: Int, before: String): UserConnection
  lastOnly(last: Int, before: String): UserConnection
  list: [UserEdge]
  others: [User]
}
scalar Cursor
type User implements Node { id: ID! }
interface Node { id: ID! }
type UserConnection { edges: [UserEdge] pageInfo: PageInfo! }
type PostConnection { edges: PostEdge pageInfo: PageInfo }
extend type PostConnection { extra: Int }
type NoFieldsConnection { x: Int }
type Thing { edges: [X] pageInfo: PageInfo! }
scalar ScalarConnection
union UnionConnection = User
type UserEdge { node: User! cursor: String! }
type PostEdge { node: [User] cursor: [String] }
type BadEdgeName { cursor: Cursor }
type ThirdConnection { edges: [BadEdgeName] pageInfo: PageInfo! }
type FourthConnection { edges: [Plain] pageInfo: PageInfo! }
type Plain { node: Cursor cursor: Int }
type FifthConnection { edges: [Int] pageInfo: PageInfo! }
type PageInfo {
  hasPreviousPage: Boolean
  hasNextPage: Boolean!
  startCursor: [String]
  endCursor: Cursor
}
type X { id: ID }
type SixthConnection { edges: [NoCursorEdge] pageInfo: PageInfo! }
type NoCursorEdge { node: X }
`

describe("relay rules", () => {
  it("relay-connection-types: connection kinds, suffixes, edges and pageInfo", async () => {
    expect(await lintGraphql("relay-connection-types", SDL)).toMatchSnapshot()
    expect(await lintGraphql("relay-connection-types", SDL, {}, "native")).toMatchSnapshot()
  })

  it("relay-page-info: PageInfo's kind and fields", async () => {
    expect(await lintGraphql("relay-page-info", SDL)).toMatchSnapshot()
    expect(await lintGraphql("relay-page-info", SDL, {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("relay-page-info", "type Query { a: Int }\nenum PageInfo { A }")).toMatchSnapshot()
    expect(await lintGraphql("relay-page-info", "type Query { a: Int }\ntype PageInfo", {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("relay-page-info", "type Query { a: Int }")).toMatchSnapshot()
  })

  it("relay-arguments: pagination arguments of fields returning connections", async () => {
    expect(await lintGraphql("relay-arguments", SDL)).toMatchSnapshot()
    expect(await lintGraphql("relay-arguments", SDL, { includeBoth: false }, "native")).toMatchSnapshot()
  })

  it("relay-edge-types: edge types and lists", async () => {
    expect(await lintGraphql("relay-edge-types", SDL)).toMatchSnapshot()
    expect(
      await lintGraphql(
        "relay-edge-types",
        SDL,
        { withEdgeSuffix: false, shouldImplementNode: false, listTypeCanWrapOnlyEdgeType: false },
        "native",
      ),
    ).toMatchSnapshot()
    expect(await lintGraphql("relay-edge-types", SDL, {}, "native")).toMatchSnapshot()
  })
})
