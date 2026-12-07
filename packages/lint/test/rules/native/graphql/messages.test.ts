// Every native-profile message of the GraphQL rules follows the native wording (`docs/rule-messages.md`).

import { describe, expect, it } from "vite-plus/test"
import { reportsOf } from "../../graphql.ts"
import { messageStyleProblems } from "../../../../src/rules/native/messages.ts"
import { graphqlRules } from "../../../../src/rules/native/graphql/index.ts"

const SDL = `schema { query: Query } schema { query: Query }
# hashtag
type Query { getUser_(Input: In): User! @deprecated a: Usr @x b: Int @deprecated(reason: "r", deletionDate: "x") }
type Mutation { m(name: In): Int! }
extend type Mutation { n: Result }
type Subscription { s: Int }
type User { userId: ID name: String n: Int }
type Result @oneOf { query: Int! }
input In @oneOf { a: Int! }
enum E { A a }
type XConnection { x: Int }
scalar YConnection
union PageInfo = User
type Z { edges: [Q] pageInfo: Int }
type Q { id: ID }
"inline" type V { x: [Int] }
extend type Gone { y: Int }
directive @d(a: Int!) on OBJECT
directive @d on OBJECT
`

const OPTIONS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  alphabetize: { fields: ["ObjectTypeDefinition"], values: true, definitions: true },
  "input-name": { checkInputType: true },
  "naming-convention": { types: "camelCase", FieldDefinition: { forbiddenPrefixes: ["get"] } },
  "require-description": { types: true, rootField: true },
}

describe("native messages of the GraphQL rules", () => {
  it("follow the style guide", async () => {
    for (const id of Object.keys(graphqlRules))
      for (const { message } of await reportsOf(id, SDL, OPTIONS[id] ?? {}, "native"))
        expect(messageStyleProblems(message), `${id}: ${message}`).toEqual([])
  })
})
