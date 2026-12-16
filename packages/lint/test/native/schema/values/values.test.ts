import { describe, expect, it } from "vite-plus/test"
import { schemaDocument } from "../../../../src/native/schema/support/schema.ts"
import { schemaEnumMatchesType } from "../../../../src/native/schema/values/enum-matches-type.ts"
import { schemaEnumUnique } from "../../../../src/native/schema/values/enum-unique.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("schema-enum-matches-type", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaEnumMatchesType)
  })

  it("allows null with nullable and x-nullable, skips schemas without type or enum", async () => {
    expect(
      await lintWith(
        schemaEnumMatchesType,
        schemaDocument("{ type: string, nullable: true, enum: [a, null] }", "3.0.3"),
      ),
    ).toEqual([])
    const swagger =
      "swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths: {}\ndefinitions:\n  A: { type: integer, x-nullable: true, enum: [1, null, 1.5, [1], {}] }\n"
    expect(await lintWith(schemaEnumMatchesType, swagger)).toEqual([
      {
        code: "schema-enum-matches-type",
        message: 'Enum value 1.5 is not of type "integer" or "null"',
        path: "definitions.A.enum.2",
        severity: 0,
      },
      {
        code: "schema-enum-matches-type",
        message: 'Enum value [1] is not of type "integer" or "null"',
        path: "definitions.A.enum.3",
        severity: 0,
      },
      {
        code: "schema-enum-matches-type",
        message: 'Enum value {} is not of type "integer" or "null"',
        path: "definitions.A.enum.4",
        severity: 0,
      },
    ])
    expect(await lintWith(schemaEnumMatchesType, schemaDocument("{ enum: [a, 1] }"))).toEqual([])
    expect(await lintWith(schemaEnumMatchesType, schemaDocument("{ type: [1], enum: a }"))).toEqual([])
  })
})

describe("schema-enum-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaEnumUnique)
  })

  it("compares values as JSON, skips schemas without an enum list", async () => {
    expect(await lintWith(schemaEnumUnique, schemaDocument("{ enum: [{ a: 1 }, { a: 1 }, 1] }"))).toEqual([
      {
        code: "schema-enum-unique",
        message: 'Enum value {"a":1} is not unique',
        path: "components.schemas.Pet.enum.1",
        severity: 0,
      },
    ])
    expect(await lintWith(schemaEnumUnique, schemaDocument("{ enum: a }"))).toEqual([])
  })
})
