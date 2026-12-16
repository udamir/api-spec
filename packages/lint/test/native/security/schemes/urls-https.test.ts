import { describe, expect, it } from "vite-plus/test"
import { schemeUrlsHttps } from "../../../../src/native/security/schemes/urls-https.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3 } from "../documents.ts"

const insecure = (path: string, url: string, name: string) => ({
  code: "security-scheme-urls-https",
  message: `URL "${url}" of security scheme "${name}" does not use https`,
  path,
  severity: 0,
})

const flows = (base: string) => ({
  implicit: { authorizationUrl: `${base}/authorize`, refreshUrl: `${base}/refresh`, scopes: {} },
  clientCredentials: { tokenUrl: `${base}/token`, scopes: {} },
  broken: "x",
})

describe("security-scheme-urls-https", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemeUrlsHttps)
  })

  it.each(OPENAPI_3)("reports plain http endpoints in OpenAPI %s", async (version) => {
    const schemes = {
      oauth: { type: "oauth2", flows: flows("http://auth.example.com") },
      oidc: { type: "openIdConnect", openIdConnectUrl: "HTTP://id.example.com/.well-known/openid-configuration" },
    }
    expect(await lintWith(schemeUrlsHttps, oas3(version, { components: { securitySchemes: schemes } }))).toEqual([
      insecure(
        "components.securitySchemes.oauth.flows.clientCredentials.tokenUrl",
        "http://auth.example.com/token",
        "oauth",
      ),
      insecure(
        "components.securitySchemes.oauth.flows.implicit.authorizationUrl",
        "http://auth.example.com/authorize",
        "oauth",
      ),
      insecure(
        "components.securitySchemes.oauth.flows.implicit.refreshUrl",
        "http://auth.example.com/refresh",
        "oauth",
      ),
      insecure(
        "components.securitySchemes.oidc.openIdConnectUrl",
        "HTTP://id.example.com/.well-known/openid-configuration",
        "oidc",
      ),
    ])
  })

  it.each(OPENAPI_3)("accepts https and relative endpoints in OpenAPI %s", async (version) => {
    const schemes = {
      oauth: { type: "oauth2", flows: flows("https://auth.example.com") },
      relative: { type: "oauth2", flows: flows("/oauth") },
    }
    expect(await lintWith(schemeUrlsHttps, oas3(version, { components: { securitySchemes: schemes } }))).toEqual([])
  })

  it("checks the OpenAPI 3.2 device and metadata URLs", async () => {
    const schemes = {
      device: {
        type: "oauth2",
        oauth2MetadataUrl: "http://auth.example.com/.well-known/oauth",
        flows: {
          deviceAuthorization: {
            deviceAuthorizationUrl: "http://auth.example.com/device",
            tokenUrl: "https://auth.example.com/token",
            scopes: {},
          },
        },
      },
    }
    expect(await lintWith(schemeUrlsHttps, oas3("3.2.0", { components: { securitySchemes: schemes } }))).toEqual([
      insecure(
        "components.securitySchemes.device.flows.deviceAuthorization.deviceAuthorizationUrl",
        "http://auth.example.com/device",
        "device",
      ),
      insecure(
        "components.securitySchemes.device.oauth2MetadataUrl",
        "http://auth.example.com/.well-known/oauth",
        "device",
      ),
    ])
  })

  it("checks Swagger 2.0", async () => {
    const oauth = {
      type: "oauth2",
      flow: "accessCode",
      authorizationUrl: "http://a.example.com/a",
      tokenUrl: "https://a.example.com/t",
      scopes: {},
    }
    expect(await lintWith(schemeUrlsHttps, oas2({ securityDefinitions: { oauth } }))).toEqual([
      insecure("securityDefinitions.oauth.authorizationUrl", "http://a.example.com/a", "oauth"),
    ])
    const secure = { ...oauth, authorizationUrl: "https://a.example.com/a" }
    expect(await lintWith(schemeUrlsHttps, oas2({ securityDefinitions: { oauth: secure } }))).toEqual([])
  })
})
