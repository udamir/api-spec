import { describe, expect, it } from "vite-plus/test"
import { stringConstrained } from "../../../../src/native/security/schemas/string-constrained.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OPENAPI_3 } from "../documents.ts"
import { inParameter, PARAMETER_SCHEMA, swagger } from "./cases.ts"

const unconstrained = (path: string) => ({
  code: "schema-string-constrained",
  message: 'String schema has neither "format", "pattern", "enum" nor "const"',
  path,
  severity: 0,
})

describe("schema-string-constrained", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(stringConstrained)
  })

  it.each(OPENAPI_3)("reports free-form request strings in OpenAPI %s", async (version) => {
    expect(await lintWith(stringConstrained, inParameter(version, { type: "string" }, { type: "string" }))).toEqual([
      unconstrained(PARAMETER_SCHEMA),
    ])
  })

  it.each(OPENAPI_3)("accepts strings with a shape in OpenAPI %s", async (version) => {
    for (const shape of [{ format: "uuid" }, { pattern: "^a$" }, { enum: ["a"] }])
      expect(await lintWith(stringConstrained, inParameter(version, { type: "string", ...shape }))).toEqual([])
  })

  it("accepts const in OpenAPI 3.1", async () => {
    expect(await lintWith(stringConstrained, inParameter("3.1.0", { type: "string", const: "a" }))).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    expect(await lintWith(stringConstrained, swagger({ type: "string" }))).toEqual([
      unconstrained("paths./pets.post.parameters.0"),
    ])
    expect(await lintWith(stringConstrained, swagger({ type: "string", format: "date" }))).toEqual([])
  })
})
