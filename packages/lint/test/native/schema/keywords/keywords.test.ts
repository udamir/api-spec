import { describe, expect, it } from "vite-plus/test"
import { schemaKeywordsMatchType } from "../../../../src/native/schema/keywords/match-type.ts"
import { schemaRangeConsistent } from "../../../../src/native/schema/keywords/range-consistent.ts"
import { schemaDocument } from "../../../../src/native/schema/support/schema.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("schema-keywords-match-type", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaKeywordsMatchType)
  })

  it("accepts number keywords on integers, skips untyped schemas, lists several types", async () => {
    expect(await lintWith(schemaKeywordsMatchType, schemaDocument("{ type: integer, minimum: 1, title: t }"))).toEqual(
      [],
    )
    expect(await lintWith(schemaKeywordsMatchType, schemaDocument("{ minimum: 1, minLength: 2 }"))).toEqual([])
    expect(await lintWith(schemaKeywordsMatchType, schemaDocument("{ type: [string, boolean], items: {} }"))).toEqual([
      {
        code: "schema-keywords-match-type",
        message: '"items" has no effect on a schema of type "string" or "boolean"',
        path: "components.schemas.Pet.items",
        severity: 1,
      },
    ])
  })

  it("checks AsyncAPI schemas", async () => {
    const doc =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\ncomponents:\n  schemas:\n    A: { type: string, properties: {} }\n"
    expect(await lintWith(schemaKeywordsMatchType, doc, { family: "asyncapi" })).toEqual([
      {
        code: "schema-keywords-match-type",
        message: '"properties" has no effect on a schema of type "string"',
        path: "components.schemas.A.properties",
        severity: 1,
      },
    ])
  })
})

describe("schema-range-consistent", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaRangeConsistent)
  })

  it("checks every pair, numbers only", async () => {
    const doc = schemaDocument(
      "{ minimum: 3, maximum: 1, exclusiveMinimum: 2, exclusiveMaximum: 2, minItems: '5', maxItems: 1 }",
    )
    expect(await lintWith(schemaRangeConsistent, doc)).toEqual([
      {
        code: "schema-range-consistent",
        message: '"minimum" 3 is greater than "maximum" 1',
        path: "components.schemas.Pet.minimum",
        severity: 0,
      },
    ])
  })
})
