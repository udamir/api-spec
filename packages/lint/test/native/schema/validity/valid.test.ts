import { describe, expect, it } from "vite-plus/test"
import { schemaDocument } from "../../../../src/native/schema/support/schema.ts"
import { schemaValid } from "../../../../src/native/schema/validity/valid.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("schema-valid", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaValid)
  })

  it("checks OpenAPI 3.0 schemas against draft 4 where they are written, once", async () => {
    const doc = [
      "openapi: 3.0.3",
      "info: { title: t, version: '1' }",
      "paths:",
      "  /a:",
      "    get:",
      "      responses:",
      "        '200':",
      "          description: ok",
      "          content: { application/json: { schema: { $ref: '#/components/schemas/A' } } }",
      "components:",
      "  schemas:",
      "    A: { type: object, properties: { b: { type: strin } } }",
      "    B: { exclusiveMaximum: true }",
      "",
    ].join("\n")
    expect(await lintWith(schemaValid, doc)).toEqual([
      {
        code: "schema-valid",
        message: 'Schema is not a valid draft-04 schema: "type" must be equal to one of the allowed values',
        path: "components.schemas.A.properties.b.type",
        severity: 0,
      },
      {
        code: "schema-valid",
        message:
          "Schema is not a valid draft-04 schema: must have property maximum when property exclusiveMaximum is present",
        path: "components.schemas.B",
        severity: 0,
      },
    ])
  })

  it("reads $schema and jsonSchemaDialect, skips unknown dialects", async () => {
    expect(
      await lintWith(schemaValid, schemaDocument("{ $schema: 'http://json-schema.org/draft-07/schema#', type: 1 }")),
    ).toEqual([
      {
        code: "schema-valid",
        message: 'Schema is not a valid draft-07 schema: "type" must be equal to one of the allowed values',
        path: "components.schemas.Pet.type",
        severity: 0,
      },
    ])
    expect(await lintWith(schemaValid, schemaDocument("{ $schema: 'https://example.com/s', type: 1 }"))).toEqual([])
    const custom =
      "openapi: 3.1.0\njsonSchemaDialect: https://example.com/d\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents: { schemas: { A: { type: 1 } } }\n"
    expect(await lintWith(schemaValid, custom)).toEqual([])
    const known = custom.replace("https://example.com/d", "https://json-schema.org/draft/2019-09/schema")
    expect((await lintWith(schemaValid, known)).map((r) => r.message)).toEqual([
      'Schema is not a valid 2019-09 schema: "type" must be equal to one of the allowed values',
    ])
  })

  it("checks AsyncAPI schemas against draft 7", async () => {
    const doc =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\ncomponents:\n  schemas:\n    A: { minLength: -1 }\n"
    expect(await lintWith(schemaValid, doc, { family: "asyncapi" })).toEqual([
      {
        code: "schema-valid",
        message: 'Schema is not a valid draft-07 schema: "minLength" must be >= 0',
        path: "components.schemas.A.minLength",
        severity: 0,
      },
    ])
  })
})

describe("schema-valid with a $schema of no string", () => {
  it("skips a schema whose dialect is not known", async () => {
    expect(await lintWith(schemaValid, schemaDocument("{ $schema: 3, type: 5 }"))).toEqual([])
  })
})
