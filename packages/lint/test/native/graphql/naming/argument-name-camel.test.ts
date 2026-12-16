import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { argumentNameCamel } from "../../../../src/native/graphql/naming/argument-name-camel.ts"

const yaml = (name: string) =>
  `graphapi: "1.0"\nqueries:\n  users:\n    type: Int\n    args:\n      ${name}: { type: Int }\n`

describe("argument-name-camel", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(argumentNameCamel)
  })

  it("checks the arguments of fields and directive definitions", async () => {
    const text = [
      "type Query { users(First: Int, after: String): [User] }",
      "type User { friends(max_count: Int): [User] }",
      "input UserInput { name: String }",
      "directive @cache(max_age: Int) on FIELD_DEFINITION",
    ].join("\n")
    expect(await lintWith(argumentNameCamel, text)).toEqual([
      {
        code: "argument-name-camel",
        message: 'Argument "max_age" of "@cache" is not camelCase',
        path: "components.directives.cache.args.max_age",
        severity: 1,
      },
      {
        code: "argument-name-camel",
        message: 'Argument "max_count" of "User.friends" is not camelCase',
        path: "components.objects.User.methods.friends.args.max_count",
        severity: 1,
      },
      {
        code: "argument-name-camel",
        message: 'Argument "First" of "Query.users" is not camelCase',
        path: "queries.users.args.First",
        severity: 1,
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(argumentNameCamel, yaml("page_size"), { file: "api.yaml" })).toEqual([
      {
        code: "argument-name-camel",
        message: 'Argument "page_size" of "Query.users" is not camelCase',
        path: "queries.users.args.page_size",
        severity: 1,
      },
    ])
    expect(await lintWith(argumentNameCamel, yaml("pageSize"), { file: "api.yaml" })).toEqual([])
  })
})
