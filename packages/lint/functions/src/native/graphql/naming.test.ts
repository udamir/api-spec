import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `type Query { getUser(_id: ID, Name: String): user_type queryAll: Int field_: Int EAN13Code: Int isOk: Boolean! hasX: Boolean! flag: Boolean! }
type user_type { id: ID }
extend type user_type { x: Int }
type Mutation { createUserMutation: Int }
enum Colors { red GREEN __x }
input userInput { a_b: Int }
interface iface { x: Int }
union Things = user_type
scalar date
directive @Auth(Role: String) on FIELD_DEFINITION
type Tagged @Auth(Role: "x") { _: Int }
type FragmentX_name { a: Int }
`

describe("naming-convention", () => {
  it("checks kinds, selectors and underscores", async () => {
    const options = {
      types: "PascalCase",
      FieldDefinition: "camelCase",
      InputValueDefinition: "camelCase",
      Argument: "camelCase",
      DirectiveDefinition: "camelCase",
      EnumValueDefinition: "UPPER_CASE",
      "FieldDefinition[parent.name.value=Query]": { forbiddenPatterns: [{ $regexp: "/^(query|get)/i" }, "/query$/i"] },
      "FieldDefinition[parent.name.value=Mutation]": { forbiddenPatterns: [/(^mutation)|(mutation$)/i] },
      "EnumTypeDefinition,EnumTypeExtension": { forbiddenPatterns: [/(^enum)|(enum$)/i] },
      "ObjectTypeDefinition,ObjectTypeExtension": { forbiddenSuffixes: ["_type"] },
    }
    expect(await lintGraphql("naming-convention", SDL, options)).toMatchSnapshot()
    expect(await lintGraphql("naming-convention", SDL, options, "native")).toMatchSnapshot()
  })

  it("checks affixes, required patterns and ignore patterns", async () => {
    const options = {
      allowLeadingUnderscore: true,
      allowTrailingUnderscore: true,
      "FieldDefinition[gqlType.gqlType.name.value=Boolean]": { style: "camelCase", requiredPrefixes: ["is", "has"] },
      "FieldDefinition[parent.name.value!=Query]": { prefix: "f", suffix: "" },
      "FieldDefinition[name.value=EAN13Code]": { ignorePattern: "^EAN13", style: "camelCase" },
      "FieldDefinition[name.value='queryAll']": { suffix: "Field", requiredSuffixes: ["All"] },
      "InputObjectTypeDefinition[name.value=/^user/]": { requiredPattern: "^input" },
      InterfaceTypeDefinition: { forbiddenPrefixes: ["i"], style: "PascalCase" },
      UnionTypeDefinition: { requiredSuffixes: ["List"] },
      ScalarTypeDefinition: { requiredPrefixes: ["Scalar"], style: "PascalCase" },
      "ObjectTypeDefinition[name.value=FragmentX_name]": { requiredPattern: { $regexp: "/_(?<camelCase>.+?)$/" } },
      "ObjectTypeDefinition[name.value=Tagged]": { requiredPattern: { $regexp: "/(?<camelCase>T.+)$/" } },
      EnumTypeDefinition: { requiredPattern: { $regexp: "/(?<Unknown>C.+)$/" } },
      DirectiveDefinition: { requiredPattern: { $regexp: "/(?<snake_case>x)$/" }, suffix: "th" },
      EnumValueDefinition: { requiredSuffixes: ["EN"], style: "UPPER_CASE", forbiddenSuffixes: ["d"] },
      "UnionTypeDefinition[name.value=Things]": { requiredPattern: { $regexp: "/^(?<PascalCase>Th.+)$/" } },
      "ScalarTypeDefinition[name.value=date]": { requiredPattern: { $regexp: "/^(?<UPPER_CASE>d.+)$/" } },
      "InterfaceTypeDefinition[name.value=iface]": { requiredPattern: { $regexp: "/(?<!x)iface/" } },
      "InputValueDefinition[name.value=a_b]": { requiredPattern: { $regexp: "/^(?<snake_case>a_b)$/" } },
      "FieldDefinition[name.value=hasX]": { requiredPattern: "^has" },
      "FieldDefinition[name.value=field_]": { requiredPattern: { $regexp: "/^f(?<camelCase>_*)i/" } },
      "FieldDefinition,[name.value=getUser]": { suffix: "Z" },
      FieldDefinitions: "camelCase",
    }
    expect(await lintGraphql("naming-convention", SDL, options)).toMatchSnapshot()
    expect(await lintGraphql("naming-convention", SDL, options, "native")).toMatchSnapshot()
  })

  it("rejects unsupported selectors and invalid conventions", async () => {
    await expect(lintGraphql("naming-convention", SDL, { "FieldDefinition > Name": "camelCase" })).rejects.toThrow(
      'the selector "FieldDefinition > Name" is not supported',
    )
    await expect(lintGraphql("naming-convention", SDL, { ":matches(FieldDefinition)": "camelCase" })).rejects.toThrow(
      '"naming-convention" options: ":matches(FieldDefinition)" is not an option of this rule',
    )
    await expect(lintGraphql("naming-convention", SDL, { FieldDefinition: "lower" })).rejects.toThrow(
      '"style" must be one of camelCase, PascalCase, snake_case, UPPER_CASE',
    )
    await expect(lintGraphql("naming-convention", SDL, { FieldDefinition: { prefix: 1 } })).rejects.toThrow(
      '"prefix" must be a string',
    )
    await expect(
      lintGraphql("naming-convention", SDL, { FieldDefinition: { forbiddenPrefixes: "x" } }),
    ).rejects.toThrow('"forbiddenPrefixes" must be an array of strings')
    await expect(
      lintGraphql("naming-convention", SDL, { FieldDefinition: { forbiddenPatterns: "x" } }),
    ).rejects.toThrow('"forbiddenPatterns" must be an array of regular expressions')
    await expect(lintGraphql("naming-convention", SDL, { FieldDefinition: { requiredPattern: 1 } })).rejects.toThrow(
      '"requiredPattern" must be a regular expression',
    )
    await expect(lintGraphql("naming-convention", SDL, { FieldDefinition: { requiredPattern: "(" } })).rejects.toThrow(
      '"requiredPattern" must be a regular expression',
    )
    await expect(lintGraphql("naming-convention", SDL, { allowLeadingUnderscore: "yes" })).rejects.toThrow(
      '"allowLeadingUnderscore" must be a boolean',
    )
  })
})

describe("naming-convention on operations", () => {
  it("skips anonymous operations", async () => {
    expect(
      await lintGraphql("naming-convention", "type Query { a: Int }\n{ a }", { OperationDefinition: "PascalCase" }),
    ).toEqual([])
  })
})
