import { describe, expect, it } from "vite-plus/test"
import { schemeNoHttpBasic } from "../../../../src/native/security/schemes/http-basic.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3, SCHEMES_3 } from "../documents.ts"

const basic = (path: string, name: string) => ({
  code: "security-scheme-no-http-basic",
  message: `Security scheme "${name}" uses HTTP Basic authentication`,
  path,
  severity: 0,
})

describe("security-scheme-no-http-basic", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemeNoHttpBasic)
  })

  it.each(OPENAPI_3)("reports HTTP Basic schemes in OpenAPI %s", async (version) => {
    const schemes = {
      ...SCHEMES_3,
      plain: { type: "http", scheme: "Basic" },
      digest: { type: "http", scheme: "digest" },
    }
    expect(await lintWith(schemeNoHttpBasic, oas3(version, { components: { securitySchemes: schemes } }))).toEqual([
      basic("components.securitySchemes.plain", "plain"),
    ])
  })

  it.each(OPENAPI_3)("accepts other schemes in OpenAPI %s", async (version) => {
    const schemes = { ...SCHEMES_3, noScheme: { type: "http" } }
    expect(await lintWith(schemeNoHttpBasic, oas3(version, { components: { securitySchemes: schemes } }))).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    const definitions = { basicAuth: { type: "basic" }, key: { type: "apiKey", name: "k", in: "header" } }
    expect(await lintWith(schemeNoHttpBasic, oas2({ securityDefinitions: definitions }))).toEqual([
      basic("securityDefinitions.basicAuth", "basicAuth"),
    ])
    expect(await lintWith(schemeNoHttpBasic, oas2({ securityDefinitions: { key: definitions.key } }))).toEqual([])
  })
})
