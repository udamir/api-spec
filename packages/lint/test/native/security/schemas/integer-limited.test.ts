import { describe, expect, it } from "vite-plus/test"
import { integerLimited } from "../../../../src/native/security/schemas/integer-limited.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OPENAPI_3 } from "../documents.ts"
import { inParameter, PARAMETER_SCHEMA, swagger } from "./cases.ts"

const unbounded = (message: string, path = PARAMETER_SCHEMA) => ({
  code: "schema-integer-limited",
  message,
  path,
  severity: 0,
})
const NEITHER = 'Integer schema has neither "minimum" nor "maximum"'

describe("schema-integer-limited", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(integerLimited)
  })

  it.each(OPENAPI_3)("reports request integers without bounds in OpenAPI %s", async (version) => {
    expect(await lintWith(integerLimited, inParameter(version, { type: "integer" }, { type: "integer" }))).toEqual([
      unbounded(NEITHER),
    ])
    expect(await lintWith(integerLimited, inParameter(version, { type: "integer", maximum: 9 }))).toEqual([
      unbounded('Integer schema has no "minimum"'),
    ])
    expect(await lintWith(integerLimited, inParameter(version, { type: "integer", minimum: 0 }))).toEqual([
      unbounded('Integer schema has no "maximum"'),
    ])
  })

  it.each(OPENAPI_3)("accepts bounded and enumerated integers in OpenAPI %s", async (version) => {
    expect(await lintWith(integerLimited, inParameter(version, { type: "integer", minimum: 0, maximum: 9 }))).toEqual(
      [],
    )
    expect(await lintWith(integerLimited, inParameter(version, { type: "integer", enum: [1, 2] }))).toEqual([])
  })

  it("reads the numeric exclusive bounds of OpenAPI 3.1, not the boolean ones of 3.0", async () => {
    const exclusive = { type: "integer", exclusiveMinimum: 0, exclusiveMaximum: 10 }
    expect(await lintWith(integerLimited, inParameter("3.1.0", exclusive))).toEqual([])
    const flags = { type: "integer", exclusiveMinimum: true, exclusiveMaximum: true }
    expect(await lintWith(integerLimited, inParameter("3.0.3", flags))).toEqual([unbounded(NEITHER)])
  })

  it("checks Swagger 2.0", async () => {
    expect(await lintWith(integerLimited, swagger({ type: "integer" }))).toEqual([
      unbounded(NEITHER, "paths./pets.post.parameters.0"),
    ])
    expect(await lintWith(integerLimited, swagger({ type: "integer", minimum: 1, maximum: 5 }))).toEqual([])
  })
})
