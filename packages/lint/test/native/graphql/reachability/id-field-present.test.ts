import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { idFieldPresent } from "../../../../src/native/graphql/reachability/id-field-present.ts"

const TEXT = [
  "schema { query: Root mutation: Write }",
  "type Root { user: User }",
  "type Write { a: Int }",
  "type User { name: String }",
  "type Account { uuid: ID }",
  "extend type Account { id: ID! }",
  "interface Node { name: String }",
  "extend type Unknown { name: String }",
].join("\n")

const yaml = (field: string) =>
  `graphapi: "1.0"\nqueries:\n  user: { $ref: "#/components/objects/User" }\ncomponents:\n  objects:\n    User:\n      title: User\n      type: object\n      methods:\n        ${field}: { type: ID }\n`

describe("id-field-present", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(idFieldPresent)
  })

  it("checks object types other than root types, with the fields of their extensions", async () => {
    expect(await lintWith(idFieldPresent, TEXT)).toEqual([
      {
        code: "id-field-present",
        message: 'Object type "User" has no "id" field',
        path: "components.objects.User",
        severity: 1,
      },
    ])
  })

  it("takes the field name from its option", async () => {
    expect(await lintWith(idFieldPresent, TEXT, { options: { name: "uuid" } })).toEqual([
      {
        code: "id-field-present",
        message: 'Object type "User" has no "uuid" field',
        path: "components.objects.User",
        severity: 1,
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(idFieldPresent, yaml("key"), { file: "api.yaml" })).toEqual([
      {
        code: "id-field-present",
        message: 'Object type "User" has no "id" field',
        path: "components.objects.User",
        severity: 1,
      },
    ])
    expect(await lintWith(idFieldPresent, yaml("id"), { file: "api.yaml" })).toEqual([])
  })
})
