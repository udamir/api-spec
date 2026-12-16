import { describe, expect, it } from "vite-plus/test"
import { schemeNoKeyInQuery } from "../../../../src/native/security/schemes/key-in-query.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3 } from "../documents.ts"

const inQuery = (path: string, key: string, name: string) => ({
  code: "security-scheme-no-key-in-query",
  message: `API key "${key}" of security scheme "${name}" is sent in the query string`,
  path,
  severity: 0,
})

const SCHEMES = {
  query: { type: "apiKey", name: "api_key", in: "query" },
  unnamed: { type: "apiKey", in: "query" },
  header: { type: "apiKey", name: "X-Key", in: "header" },
  cookie: { type: "apiKey", name: "session", in: "cookie" },
  http: { type: "http", scheme: "bearer", in: "query" },
}

describe("security-scheme-no-key-in-query", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemeNoKeyInQuery)
  })

  it.each(OPENAPI_3)("reports API keys in the query in OpenAPI %s", async (version) => {
    expect(await lintWith(schemeNoKeyInQuery, oas3(version, { components: { securitySchemes: SCHEMES } }))).toEqual([
      inQuery("components.securitySchemes.query.in", "api_key", "query"),
      inQuery("components.securitySchemes.unnamed.in", "", "unnamed"),
    ])
  })

  it.each(OPENAPI_3)("accepts keys in headers and cookies in OpenAPI %s", async (version) => {
    const { header, cookie } = SCHEMES
    const text = oas3(version, { components: { securitySchemes: { header, cookie } } })
    expect(await lintWith(schemeNoKeyInQuery, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    const { query, header } = SCHEMES
    expect(await lintWith(schemeNoKeyInQuery, oas2({ securityDefinitions: { query, header } }))).toEqual([
      inQuery("securityDefinitions.query.in", "api_key", "query"),
    ])
    expect(await lintWith(schemeNoKeyInQuery, oas2({ securityDefinitions: { header } }))).toEqual([])
  })
})
