import { describe, expect, it } from "vite-plus/test"
import { exampleMatchesSchema } from "../../../../src/native/openapi/examples/matches-schema.ts"
import { exampleValueExclusive } from "../../../../src/native/openapi/examples/value-exclusive.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const examplesDocument = (version: string): string =>
  `openapi: ${version}\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  examples:\n    A: { value: 1, dataValue: 1, serializedValue: '1', externalValue: x }\n    B: 3\n`

describe("example rules", () => {
  it("behave as their examples say", async () => {
    await expectExamples(exampleValueExclusive)
    await expectExamples(exampleMatchesSchema)
  })

  it("checks the OpenAPI 3.2 pairs only in 3.2", async () => {
    expect((await lintWith(exampleValueExclusive, examplesDocument("3.2.0"))).map((r) => r.message)).toEqual([
      'Example has both "value" and "dataValue"',
      'Example has both "serializedValue" and "externalValue"',
      'Example has both "value" and "externalValue"',
      'Example has both "value" and "serializedValue"',
    ])
    expect((await lintWith(exampleValueExclusive, examplesDocument("3.1.0"))).map((r) => r.message)).toEqual([
      'Example has both "value" and "externalValue"',
    ])
  })

  it("validates OpenAPI 2.0 response examples", async () => {
    const doc = [
      "swagger: '2.0'",
      "info: { title: t, version: '1' }",
      "paths:",
      "  /a:",
      "    get:",
      "      parameters: [{ name: q, in: query, type: integer, default: x }]",
      "      responses:",
      "        '200': { description: ok, schema: { type: integer }, examples: { application/json: x } }",
      "",
    ].join("\n")
    expect((await lintWith(exampleMatchesSchema, doc)).map((r) => r.path)).toEqual([
      "paths./a.get.responses.200.examples.application/json",
    ])
  })
})
