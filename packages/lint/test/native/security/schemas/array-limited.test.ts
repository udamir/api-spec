import { describe, expect, it } from "vite-plus/test"
import { arrayLimited } from "../../../../src/native/security/schemas/array-limited.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OPENAPI_3 } from "../documents.ts"
import { BODY_SCHEMA, inBody, inParameter, swagger } from "./cases.ts"

const unlimited = (path: string) => ({
  code: "schema-array-limited",
  message: 'Array schema has no "maxItems"',
  path,
  severity: 0,
})

describe("schema-array-limited", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(arrayLimited)
  })

  it.each(OPENAPI_3)("reports request arrays without maxItems in OpenAPI %s", async (version) => {
    const items = { type: "integer" }
    expect(await lintWith(arrayLimited, inBody(version, { type: "array", items }))).toEqual([unlimited(BODY_SCHEMA)])
    expect(await lintWith(arrayLimited, inParameter(version, { type: "integer" }, { type: "array", items }))).toEqual(
      [],
    )
  })

  it.each(OPENAPI_3)("accepts limited arrays in OpenAPI %s", async (version) => {
    expect(
      await lintWith(arrayLimited, inBody(version, { type: "array", maxItems: 3, items: { type: "integer" } })),
    ).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    expect(await lintWith(arrayLimited, swagger({ type: "array", items: { type: "integer" } }))).toEqual([
      unlimited("paths./pets.post.parameters.0"),
    ])
    expect(await lintWith(arrayLimited, swagger({ type: "array", maxItems: 2, items: { type: "integer" } }))).toEqual(
      [],
    )
  })
})
