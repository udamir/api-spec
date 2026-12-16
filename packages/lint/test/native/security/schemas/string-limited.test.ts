import { describe, expect, it } from "vite-plus/test"
import { stringLimited } from "../../../../src/native/security/schemas/string-limited.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OPENAPI_3 } from "../documents.ts"
import { BODY_SCHEMA, inBody, inParameter, PARAMETER_SCHEMA, swagger } from "./cases.ts"

const unlimited = (path: string) => ({
  code: "schema-string-limited",
  message: 'String schema has neither "maxLength", "enum" nor "const"',
  path,
  severity: 0,
})

describe("schema-string-limited", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(stringLimited)
  })

  it.each(OPENAPI_3)("reports request strings without a limit, not response ones, in OpenAPI %s", async (version) => {
    expect(await lintWith(stringLimited, inParameter(version, { type: "string" }, { type: "string" }))).toEqual([
      unlimited(PARAMETER_SCHEMA),
    ])
    const body = { type: "object", properties: { name: { type: "string" }, tag: { type: "string", enum: ["a"] } } }
    expect(await lintWith(stringLimited, inBody(version, body))).toEqual([unlimited(`${BODY_SCHEMA}.properties.name`)])
  })

  it.each(OPENAPI_3)("accepts limited strings in OpenAPI %s", async (version) => {
    expect(await lintWith(stringLimited, inParameter(version, { type: "string", maxLength: 10 }))).toEqual([])
    expect(await lintWith(stringLimited, inParameter(version, { type: "integer" }))).toEqual([])
  })

  it("reads type lists and const of OpenAPI 3.1", async () => {
    expect(await lintWith(stringLimited, inParameter("3.1.0", { type: ["string", "null"] }))).toEqual([
      unlimited(PARAMETER_SCHEMA),
    ])
    expect(await lintWith(stringLimited, inParameter("3.1.0", { type: ["string", 1], const: "a" }))).toEqual([])
  })

  it("checks Swagger 2.0 parameters and body schemas", async () => {
    const body = { type: "object", additionalProperties: false, properties: { name: { type: "string" } } }
    expect(await lintWith(stringLimited, swagger({ type: "string" }, body))).toEqual([
      unlimited("paths./pets.post.parameters.0"),
      unlimited("paths./pets.post.parameters.1.schema.properties.name"),
    ])
    expect(await lintWith(stringLimited, swagger({ type: "array", items: { type: "string" } }))).toEqual([
      unlimited("paths./pets.post.parameters.0.items"),
    ])
    expect(await lintWith(stringLimited, swagger({ type: "string", maxLength: 5 }))).toEqual([])
  })
})
