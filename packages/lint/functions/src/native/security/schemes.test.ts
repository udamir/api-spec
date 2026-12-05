import { describe, expect, it } from "vite-plus/test"
import { oas2, oas3 } from "../../../test/native-meta-support.ts"
import {
  authInsecureSchemes,
  authUrlsHttps,
  jwtBestPractices,
  noApiKeysInUrl,
  noHttpBasic,
  oauthNoImplicitFlow,
  oauthNoPasswordFlow,
  run,
  shortLivedAccessTokens,
} from "../../../test/security-tree.ts"

const schemes = {
  basic: { type: "http", scheme: "Basic" },
  bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Conforms to RFC8725." },
  jwt: { type: "http", scheme: "bearer", bearerFormat: "jwt", description: "A token" },
  bare: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
  negotiate: { type: "http", scheme: "Negotiate" },
  noScheme: { type: "http" },
  query: { type: "apiKey", in: "query", name: "k" },
  path: { type: "apiKey", in: "path", name: "k" },
  header: { type: "apiKey", in: "header", name: "k" },
  oauth: {
    type: "oauth2",
    flows: {
      implicit: { authorizationUrl: "http://a.test/auth", scopes: {} },
      password: { tokenUrl: "https://a.test/token", refreshUrl: "https://a.test/r", scopes: {} },
      clientCredentials: { tokenUrl: "/token", scopes: {} },
      "x-flow": "nonsense",
    },
  },
  empty: { type: "oauth2", flows: {} },
  oidc: { type: "openIdConnect", openIdConnectUrl: "ftp://a.test/.well-known" },
}

const doc = oas3({ components: { securitySchemes: schemes } })
const swagger = oas2({
  securityDefinitions: {
    basic: { type: "basic" },
    implicit: { type: "oauth2", flow: "implicit", authorizationUrl: "http://a.test" },
    password: { type: "oauth2", flow: "password", tokenUrl: "https://a.test" },
  },
})

describe("security scheme rules", () => {
  it("no-http-basic", () => {
    expect(run(noHttpBasic, doc)).toEqual([
      '/components/securitySchemes/basic/scheme Security scheme "basic" uses HTTP basic authentication',
    ])
    expect(run(noHttpBasic, swagger)).toEqual([
      '/securityDefinitions/basic/type Security scheme "basic" uses HTTP basic authentication',
    ])
  })

  it("no-api-keys-in-url", () => {
    expect(run(noApiKeysInUrl, doc)).toEqual([
      '/components/securitySchemes/path/in Security scheme "path" passes the API key in the "path"',
      '/components/securitySchemes/query/in Security scheme "query" passes the API key in the "query"',
    ])
  })

  it("auth-insecure-schemes", () => {
    expect(run(authInsecureSchemes, doc)).toEqual([
      '/components/securitySchemes/negotiate/scheme Security scheme "negotiate" uses the insecure HTTP scheme "negotiate"',
    ])
    expect(run(authInsecureSchemes, doc, { options: { schemes: ["bearer"] } })).toHaveLength(3)
  })

  it("jwt-best-practices: OAuth 2 schemes unless vacuum's pin turns them off", () => {
    expect(run(jwtBestPractices, doc)).toEqual([
      '/components/securitySchemes/bare/description Security scheme "bare" has no "description" that mentions "RFC8725"',
      '/components/securitySchemes/empty/description Security scheme "empty" has no "description" that mentions "RFC8725"',
      '/components/securitySchemes/jwt/description Security scheme "jwt" does not mention "RFC8725" in its "description"',
      '/components/securitySchemes/oauth/description Security scheme "oauth" has no "description" that mentions "RFC8725"',
    ])
    expect(run(jwtBestPractices, doc, { options: { oauth2: false } })).toHaveLength(2)
    expect(jwtBestPractices.pins).toEqual({ vacuum: { oauth2: false } })
  })

  it("short-lived-access-tokens: OpenAPI 3.x flows other than client credentials", () => {
    expect(run(shortLivedAccessTokens, doc)).toEqual([
      '/components/securitySchemes/oauth/flows/implicit/refreshUrl OAuth flow "implicit" of security scheme "oauth" has no "refreshUrl"',
    ])
    expect(run(shortLivedAccessTokens, swagger)).toEqual([])
  })

  it("the OAuth password and implicit flows", () => {
    expect(run(oauthNoPasswordFlow, doc)).toEqual([
      '/components/securitySchemes/oauth/flows/password Security scheme "oauth" uses the OAuth "password" flow',
    ])
    expect(run(oauthNoImplicitFlow, doc)).toEqual([
      '/components/securitySchemes/oauth/flows/implicit Security scheme "oauth" uses the OAuth "implicit" flow',
    ])
    expect(run(oauthNoPasswordFlow, swagger)).toEqual([
      '/securityDefinitions/password/flow Security scheme "password" uses the OAuth "password" flow',
    ])
    expect(run(oauthNoImplicitFlow, swagger)).toEqual([
      '/securityDefinitions/implicit/flow Security scheme "implicit" uses the OAuth "implicit" flow',
    ])
  })

  it("auth-urls-https", () => {
    expect(run(authUrlsHttps, doc)).toEqual([
      '/components/securitySchemes/oauth/flows/implicit/authorizationUrl Security scheme "oauth" URL "http://a.test/auth" does not use https',
      '/components/securitySchemes/oidc/openIdConnectUrl Security scheme "oidc" URL "ftp://a.test/.well-known" does not use https',
    ])
    expect(run(authUrlsHttps, swagger)).toEqual([
      '/securityDefinitions/implicit/authorizationUrl Security scheme "implicit" URL "http://a.test" does not use https',
    ])
  })
})
