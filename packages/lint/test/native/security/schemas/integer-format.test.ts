import { describe, expect, it } from "vite-plus/test"
import { integerFormat } from "../../../../src/native/security/schemas/integer-format.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OPENAPI_3 } from "../documents.ts"
import { inParameter, PARAMETER_SCHEMA, swagger } from "./cases.ts"

const noSize = (path = PARAMETER_SCHEMA) => ({
  code: "schema-integer-format",
  message: 'Integer schema has neither the format "int32" nor "int64"',
  path,
  severity: 0,
})

describe("schema-integer-format", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(integerFormat)
  })

  it.each(OPENAPI_3)("reports request integers without a size in OpenAPI %s", async (version) => {
    expect(await lintWith(integerFormat, inParameter(version, { type: "integer" }, { type: "integer" }))).toEqual([
      noSize(),
    ])
    expect(await lintWith(integerFormat, inParameter(version, { type: "integer", format: "uint8" }))).toEqual([
      noSize(),
    ])
  })

  it.each(OPENAPI_3)("accepts int32 and int64 in OpenAPI %s", async (version) => {
    expect(await lintWith(integerFormat, inParameter(version, { type: "integer", format: "int32" }))).toEqual([])
    expect(await lintWith(integerFormat, inParameter(version, { type: "integer", format: "int64" }))).toEqual([])
    expect(await lintWith(integerFormat, inParameter(version, { type: "number" }))).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    expect(await lintWith(integerFormat, swagger({ type: "integer" }))).toEqual([
      noSize("paths./pets.post.parameters.0"),
    ])
    expect(await lintWith(integerFormat, swagger({ type: "integer", format: "int64" }))).toEqual([])
  })
})
