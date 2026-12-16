import { describe, expect, it } from "vite-plus/test"
import { noCredentialInUrl } from "../../../../src/native/security/parameters/credential.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OK, OPENAPI_3 } from "../documents.ts"

const credential = (path: string, name: string, location: string) => ({
  code: "parameter-no-credential-in-url",
  message: `Parameter "${name}" in "${location}" looks like a credential`,
  path,
  severity: 0,
})

const PARAMETERS = [
  { name: "api_key", in: "query", schema: { type: "string" } },
  { name: "token", in: "path", required: true, schema: { type: "string" } },
  { name: "Authorization", in: "header", schema: { type: "string" } },
  { name: "session", in: "cookie", schema: { type: "string" } },
  { name: "limit", in: "query", schema: { type: "integer" } },
  { in: "query" },
  { name: "password" },
]

describe("parameter-no-credential-in-url", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(noCredentialInUrl)
  })

  it.each(OPENAPI_3)("reports credentials in queries and paths in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      paths: { "/pets/{token}": { get: { parameters: PARAMETERS, responses: { "200": OK } } } },
    })
    const results = (await lintWith(noCredentialInUrl, text)).filter((result) => result.code === noCredentialInUrl.id)
    expect(results).toEqual([
      credential("paths./pets/{token}.get.parameters.0", "api_key", "query"),
      credential("paths./pets/{token}.get.parameters.1", "token", "path"),
    ])
  })

  it.each(OPENAPI_3)("accepts credentials in headers and cookies in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      paths: { "/pets": { get: { parameters: PARAMETERS.slice(2, 5), responses: { "200": OK } } } },
    })
    expect(await lintWith(noCredentialInUrl, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    const parameters = [
      { name: "password", in: "query", type: "string" },
      { name: "X-Password", in: "header", type: "string" },
    ]
    expect(
      await lintWith(
        noCredentialInUrl,
        oas2({ paths: { "/pets": { get: { parameters, responses: { "200": OK } } } } }),
      ),
    ).toEqual([credential("paths./pets.get.parameters.0", "password", "query")])
    const safe = [parameters[1]]
    expect(
      await lintWith(
        noCredentialInUrl,
        oas2({ paths: { "/pets": { get: { parameters: safe, responses: { "200": OK } } } } }),
      ),
    ).toEqual([])
  })
})
