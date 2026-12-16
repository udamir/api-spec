import { describe, expect, it } from "vite-plus/test"
import { oauthNoImplicit, oauthNoPassword } from "../../../../src/native/security/schemes/oauth-flows.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3 } from "../documents.ts"

const allowed = (code: string, path: string, flow: string) => ({
  code,
  message: `Security scheme "oauth" allows the "${flow}" flow`,
  path,
  severity: 0,
})

const FLOWS = {
  implicit: { authorizationUrl: "https://a.example.com/a", scopes: {} },
  password: { tokenUrl: "https://a.example.com/t", scopes: {} },
}
const CODE = {
  authorizationCode: { authorizationUrl: "https://a.example.com/a", tokenUrl: "https://a.example.com/t", scopes: {} },
}

describe.each([
  ["security-oauth-no-implicit", oauthNoImplicit, "implicit"],
  ["security-oauth-no-password", oauthNoPassword, "password"],
] as const)("%s", (code, spec, flow) => {
  it("behaves as its examples say", async () => {
    await expectExamples(spec)
  })

  it.each(OPENAPI_3)("reports the flow in OpenAPI %s", async (version) => {
    const schemes = {
      oauth: { type: "oauth2", flows: { ...FLOWS, ...CODE } },
      other: { type: "http", scheme: "bearer", flows: FLOWS },
    }
    expect(await lintWith(spec, oas3(version, { components: { securitySchemes: schemes } }))).toEqual([
      allowed(code, `components.securitySchemes.oauth.flows.${flow}`, flow),
    ])
  })

  it.each(OPENAPI_3)("accepts other flows in OpenAPI %s", async (version) => {
    const schemes = { oauth: { type: "oauth2", flows: CODE }, bare: { type: "oauth2" } }
    expect(await lintWith(spec, oas3(version, { components: { securitySchemes: schemes } }))).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    const oauth = {
      type: "oauth2",
      flow,
      authorizationUrl: "https://a.example.com/a",
      tokenUrl: "https://a.example.com/t",
      scopes: {},
    }
    expect(await lintWith(spec, oas2({ securityDefinitions: { oauth } }))).toEqual([
      allowed(code, "securityDefinitions.oauth.flow", flow),
    ])
    expect(await lintWith(spec, oas2({ securityDefinitions: { oauth: { ...oauth, flow: "application" } } }))).toEqual(
      [],
    )
  })
})
