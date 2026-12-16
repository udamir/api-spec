import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { fieldNameCamel } from "../../../../src/native/graphql/naming/field-name-camel.ts"

const yaml = (name: string) => `graphapi: "1.0"\nqueries:\n  ${name}: { type: Int }\n`

describe("field-name-camel", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(fieldNameCamel)
  })

  it("checks the fields of objects, interfaces, input objects, root types and extensions", async () => {
    const text = [
      "type Query { get_user: User }",
      "interface Named { Name: String }",
      "type User implements Named { Name: String id: ID }",
      "extend type User { last_seen: String }",
      "input UserInput { first_name: String }",
    ].join("\n")
    expect(await lintWith(fieldNameCamel, text)).toEqual([
      {
        code: "field-name-camel",
        message: 'Field "UserInput.first_name" is not camelCase',
        path: "components.inputObjects.UserInput.properties.first_name",
        severity: 1,
      },
      {
        code: "field-name-camel",
        message: 'Field "Named.Name" is not camelCase',
        path: "components.interfaces.Named.methods.Name",
        severity: 1,
      },
      {
        code: "field-name-camel",
        message: 'Field "User.Name" is not camelCase',
        path: "components.objects.User.methods.Name",
        severity: 1,
      },
      {
        code: "field-name-camel",
        message: 'Field "User.last_seen" is not camelCase',
        path: "components.objects.User.methods.last_seen",
        severity: 1,
      },
      {
        code: "field-name-camel",
        message: 'Field "Query.get_user" is not camelCase',
        path: "queries.get_user",
        severity: 1,
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(fieldNameCamel, yaml("user_count"), { file: "api.yaml" })).toEqual([
      {
        code: "field-name-camel",
        message: 'Field "Query.user_count" is not camelCase',
        path: "queries.user_count",
        severity: 1,
      },
    ])
    expect(await lintWith(fieldNameCamel, yaml("userCount"), { file: "api.yaml" })).toEqual([])
  })
})
