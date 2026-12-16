import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { fieldNoTypePrefix } from "../../../../src/native/graphql/naming/field-no-type-prefix.ts"

const yaml = (name: string) =>
  `graphapi: "1.0"\nqueries:\n  user:\n    $ref: "#/components/objects/User"\ncomponents:\n  objects:\n    User:\n      title: User\n      type: object\n      methods:\n        ${name}: { type: String }\n`

describe("field-no-type-prefix", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(fieldNoTypePrefix)
  })

  it("compares names by words, case-insensitively", async () => {
    const text = [
      "type Query { pet: Pet queryCount: Int }",
      "type Pet { petrol: Int pet_name: String PetAge: Int pet: Int name: String }",
      "type UserProfile { userProfileId: ID user: String }",
      "input PetInput { petInputName: String }",
    ].join("\n")
    expect(await lintWith(fieldNoTypePrefix, text)).toEqual([
      {
        code: "field-no-type-prefix",
        message: 'Field "petInputName" repeats its type name "PetInput"',
        path: "components.inputObjects.PetInput.properties.petInputName",
        severity: 1,
      },
      {
        code: "field-no-type-prefix",
        message: 'Field "PetAge" repeats its type name "Pet"',
        path: "components.objects.Pet.methods.PetAge",
        severity: 1,
      },
      {
        code: "field-no-type-prefix",
        message: 'Field "pet" repeats its type name "Pet"',
        path: "components.objects.Pet.methods.pet",
        severity: 1,
      },
      {
        code: "field-no-type-prefix",
        message: 'Field "pet_name" repeats its type name "Pet"',
        path: "components.objects.Pet.methods.pet_name",
        severity: 1,
      },
      {
        code: "field-no-type-prefix",
        message: 'Field "userProfileId" repeats its type name "UserProfile"',
        path: "components.objects.UserProfile.methods.userProfileId",
        severity: 1,
      },
      {
        code: "field-no-type-prefix",
        message: 'Field "queryCount" repeats its type name "Query"',
        path: "queries.queryCount",
        severity: 1,
      },
    ])
  })

  it("ignores a type name without words", async () => {
    expect(await lintWith(fieldNoTypePrefix, "type Query { a: _ }\ntype _ { b: Int }\n")).toEqual([])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(fieldNoTypePrefix, yaml("userName"), { file: "api.yaml" })).toEqual([
      {
        code: "field-no-type-prefix",
        message: 'Field "userName" repeats its type name "User"',
        path: "components.objects.User.methods.userName",
        severity: 1,
      },
    ])
    expect(await lintWith(fieldNoTypePrefix, yaml("name"), { file: "api.yaml" })).toEqual([])
  })
})
