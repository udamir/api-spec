import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { descriptionPresent } from "../../../../src/native/graphql/descriptions/description-present.ts"

const TEXT = [
  "type Query { users(first: Int): [User] }",
  '"   "\ninterface Named { name: String }',
  '"A person."\ntype User implements Named { "The name." name: String role: Role }',
  "extend type User { age: Int }",
  "union Thing = User",
  "scalar Date",
  "enum Role { ADMIN }",
  'input UserInput { "Set." name: String other: Int }',
  "directive @cache(maxAge: Int) on FIELD_DEFINITION",
].join("\n")

const ALL = ["types", "fields", "arguments", "enumValues", "directives"]

const yaml = (description: string) =>
  `graphapi: "1.0"\nrootTypes:\n  query: { description: Root. }\nqueries:\n  a:\n    type: Int\n${description}`

describe("description-present", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(descriptionPresent)
  })

  it("checks types and fields by default; whitespace is no description", async () => {
    expect((await lintWith(descriptionPresent, TEXT)).map((result) => `${result.path} ${result.message}`)).toEqual([
      ' Object type "Query" has no description',
      'components.enums.Role Enum type "Role" has no description',
      'components.inputObjects.UserInput Input object type "UserInput" has no description',
      'components.inputObjects.UserInput.properties.other Input field "UserInput.other" has no description',
      'components.interfaces.Named Interface type "Named" has no description',
      'components.interfaces.Named.methods.name Field "Named.name" has no description',
      'components.objects.User.methods.age Field "User.age" has no description',
      'components.objects.User.methods.role Field "User.role" has no description',
      'components.scalars.Date Scalar type "Date" has no description',
      'components.unions.Thing Union type "Thing" has no description',
      'queries.users Field "Query.users" has no description',
    ])
  })

  it("checks arguments, enum values and directives when configured", async () => {
    const results = await lintWith(descriptionPresent, TEXT, {
      options: { kinds: ["arguments", "enumValues", "directives"] },
    })
    expect(results.map((result) => `${result.path} ${result.message}`)).toEqual([
      'components.directives.cache Directive "@cache" has no description',
      'components.directives.cache.args.maxAge Argument "maxAge" of "@cache" has no description',
      'components.enums.Role.values.ADMIN Enum value "ADMIN" of "Role" has no description',
      'queries.users.args.first Argument "first" of "Query.users" has no description',
    ])
    expect(results.every((result) => result.severity === 1 && result.code === "description-present")).toBe(true)
  })

  it("accepts a fully described schema", async () => {
    const text = [
      '"Root."\ntype Query { "Users." users("Count." first: Int): [String] "Role." role: Role }',
      '"Roles."\nenum Role { "Admin." ADMIN }',
      '"Caching."\ndirective @cache("Seconds." maxAge: Int) on FIELD_DEFINITION',
    ].join("\n")
    expect(await lintWith(descriptionPresent, text, { options: { kinds: ALL } })).toEqual([])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(descriptionPresent, yaml(""), { file: "api.yaml" })).toEqual([
      { code: "description-present", message: 'Field "Query.a" has no description', path: "queries.a", severity: 1 },
    ])
    expect(await lintWith(descriptionPresent, yaml("    description: A.\n"), { file: "api.yaml" })).toEqual([])
  })
})
