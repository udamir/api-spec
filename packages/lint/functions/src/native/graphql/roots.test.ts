import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `type Query {
  user(id: ID!, Input: UserInput): User!
  count: Int!
  list: [User]!
  ghost: Missing!
  me: User
}
type Mutation {
  createUser(input: CreateUserInput!): User
  rename(name: String, input: renameinput): String
  delete(data: [DeleteInput!]): Boolean!
  noArgs: Result
  unknown: Missing
}
extend type Mutation { promote(user: ID): Result! }
type Subscription { changed: User }
type User { id: ID! }
type Result { query: Query }
input UserInput { id: ID }
input CreateUserInput { name: String }
input renameInput { name: String }
input DeleteInput { id: ID }
interface Mutation2 { x(arg: Int): Int }
`

describe("root type rules", () => {
  it("input-name: argument names, and input type names with checkInputType", async () => {
    expect(await lintGraphql("input-name", SDL)).toMatchSnapshot()
    expect(
      await lintGraphql("input-name", SDL, { checkInputType: true, checkQueries: true }, "native"),
    ).toMatchSnapshot()
    expect(
      await lintGraphql("input-name", SDL, {
        checkInputType: true,
        caseSensitiveInputType: false,
        checkMutations: false,
      }),
    ).toEqual([])
    expect(
      await lintGraphql("input-name", SDL, { checkInputType: true, caseSensitiveInputType: false }),
    ).toMatchSnapshot()
  })

  it("no-root-type: the disallowed root types' definitions and extensions", async () => {
    expect(await lintGraphql("no-root-type", SDL)).toMatchSnapshot()
    expect(await lintGraphql("no-root-type", SDL, { disallow: ["subscription"] }, "native")).toMatchSnapshot()
    expect(await lintGraphql("no-root-type", SDL, { disallow: ["mutation"] })).toHaveLength(2)
    await expect(lintGraphql("no-root-type", SDL, { disallow: ["query"] })).rejects.toThrow(
      '"disallow" must hold "mutation" or "subscription"',
    )
  })

  it("no-scalar-result-type-on-mutation and require-field-of-type-query-in-mutation-result", async () => {
    expect(await lintGraphql("no-scalar-result-type-on-mutation", SDL)).toMatchSnapshot()
    expect(await lintGraphql("no-scalar-result-type-on-mutation", SDL, {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("require-field-of-type-query-in-mutation-result", SDL)).toMatchSnapshot()
    expect(await lintGraphql("require-field-of-type-query-in-mutation-result", SDL, {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("require-field-of-type-query-in-mutation-result", "type Mutation { a: Int }")).toEqual([])
    expect(await lintGraphql("no-scalar-result-type-on-mutation", "type Query { a: Int }")).toEqual([])
  })

  it("require-nullable-result-in-root: non-null named results of query and mutation fields", async () => {
    expect(await lintGraphql("require-nullable-result-in-root", SDL)).toMatchSnapshot()
    expect(await lintGraphql("require-nullable-result-in-root", SDL, {}, "native")).toMatchSnapshot()
  })
})
