import { describe, expect, it } from "vite-plus/test"
import {
  async2,
  async3,
  oas2,
  oas3,
  operationSecurityDefined,
  redocly,
  run,
  serverSecurityDefined,
} from "../../../test/native-meta-tree.ts"

const oauth = {
  type: "oauth2",
  flows: { implicit: { $ref: "#/components/x-flow" }, password: { tokenUrl: "t" } },
}

const openapi = oas3({
  security: [{ oauth: ["read", "admin"] }, { key: [] }],
  paths: {
    "/p": { get: { security: [{ missing: [] }, { oauth: [] }, { oauth: "x" }] } },
  },
  components: {
    securitySchemes: { oauth, key: { type: "apiKey", in: "header", name: "k" }, ref: { $ref: "#/components/x-key" } },
    "x-flow": { authorizationUrl: "a", scopes: { read: "r" } },
    "x-key": { type: "apiKey" },
  },
  "x-webhooks": { hook: { post: { security: [{ nothere: [] }, "x"] } } },
})

const writtenRef = () => ({ source: "a.yaml", path: [], ref: "schemes.yaml#/Key" })
const external = () => ({ source: "a.yaml", path: [], ref: "schemes.yaml" })

describe("operation-security-defined", () => {
  it("natively: schemes defined and OAuth2 scopes declared", () => {
    expect(run(operationSecurityDefined, openapi)).toEqual([
      '/paths/~1p/get/security/0/missing^ Security scheme "missing" is not defined',
      '/security/0/oauth/1 Scope "admin" is not defined in security scheme "oauth"',
    ])
    expect(run(operationSecurityDefined, openapi, { options: { requireScopes: true } })).toEqual([
      '/paths/~1p/get/security/0/missing^ Security scheme "missing" is not defined',
      '/paths/~1p/get/security/1/oauth^ Security requirement "oauth" lists no scopes',
      '/paths/~1p/get/security/2/oauth^ Security requirement "oauth" lists no scopes',
      '/security/0/oauth/1 Scope "admin" is not defined in security scheme "oauth"',
    ])
    expect(run(operationSecurityDefined, openapi, { facets: ["scheme"] })).toEqual([
      '/paths/~1p/get/security/0/missing^ Security scheme "missing" is not defined',
    ])
  })

  it("OpenAPI 2.0 scopes and 3.2 scheme URIs", () => {
    const swagger = oas2({
      securityDefinitions: { o: { type: "oauth2", scopes: { a: "a" } }, n: { type: "oauth2" } },
      security: [{ o: ["a", "b"], n: ["c"] }],
    })
    expect(run(operationSecurityDefined, swagger)).toEqual([
      '/security/0/n/0 Scope "c" is not defined in security scheme "n"',
      '/security/0/o/1 Scope "b" is not defined in security scheme "o"',
    ])
    const uri = oas3({ security: [{ "https://x.test/s#a": [] }, { "a b": [] }, { plain: [] }] }, "3.2.0")
    expect(run(operationSecurityDefined, uri)).toEqual([
      '/security/1/a b^ Security scheme "a b" is not defined',
      '/security/2/plain^ Security scheme "plain" is not defined',
    ])
  })

  it("Redocly: security-defined's scheme part and security-scopes-defined, `x-webhooks`", () => {
    expect(redocly(operationSecurityDefined, openapi, { facets: ["scheme", "scopes", "x-webhooks"] })).toEqual([
      "/paths/~1p/get/security/0/missing^ There is no `missing` security scheme defined.",
      '/security/0/oauth/1 The "admin" scope is not defined in the "oauth" security scheme.',
      "/x-webhooks/hook/post/security/0/nothere^ There is no `nothere` security scheme defined.",
    ])
    const scopes = { facets: ["scopes"], options: { requireScopes: true } }
    expect(redocly(operationSecurityDefined, openapi, scopes)).toContain(
      '/paths/~1p/get/security/1/oauth^ The "oauth" security requirement must list at least one scope.',
    )
  })

  it("AsyncAPI 2: operation requirements (servers belong to server-security-defined)", () => {
    const document = async2({
      servers: { s: { url: "u", protocol: "p", security: [{ nope: [] }, { o: ["z"] }] } },
      channels: { c: { subscribe: { security: [{ none: [] }, { o: ["a", "b"] }] } } },
      components: {
        securitySchemes: { o: { type: "oauth2", flows: { implicit: { scopes: { a: "a" } } } }, empty: null },
      },
    })
    expect(run(operationSecurityDefined, document)).toEqual([
      '/channels/c/subscribe/security/0/none^ Security scheme "none" is not defined',
      '/channels/c/subscribe/security/1/o/1 Scope "b" is not defined in security scheme "o"',
    ])
    expect(run(serverSecurityDefined, document)).toEqual([
      '/servers/s/security/0/nope^ Security scheme "nope" is not defined',
      '/servers/s/security/1/o/0 Scope "z" is not defined in security scheme "o"',
    ])
    // Redocly's scopes rule covers server requirements too; its scheme part of servers is server-security-defined's
    expect(redocly(operationSecurityDefined, document, { facets: ["scopes"] })).toEqual([
      '/channels/c/subscribe/security/1/o/1 The "b" scope is not defined in the "o" security scheme.',
      '/servers/s/security/1/o/0 The "z" scope is not defined in the "o" security scheme.',
    ])
    expect(redocly(serverSecurityDefined, document, { facets: ["server"] })).toEqual([
      "/servers/s/security/0/nope^ There is no `nope` security scheme defined.",
    ])
    // a requirement written as a `$ref` is checked where its target is written
    const referenced = async2({
      channels: { c: { publish: { security: [{ $ref: "#/components/x-requirement" }] } } },
      components: { "x-requirement": { gone: [] } },
    })
    expect(run(operationSecurityDefined, referenced)).toEqual([
      '/components/x-requirement/gone^ Security scheme "gone" is not defined',
    ])
    const valueless = async2({
      servers: { s: { url: "u", protocol: "p", security: [{ empty: [] }] } },
      components: { securitySchemes: { empty: null } },
    })
    expect(redocly(serverSecurityDefined, valueless, { facets: ["server"] })).toEqual([
      "/servers/s/security/0/empty^ There is no `empty` security scheme defined.",
    ])
  })

  const async3Document = async3({
    servers: {
      s: {
        host: "h",
        protocol: "p",
        security: [{ $ref: "#/components/schemas/X" }, { type: "oauth2", scopes: ["q"], flows: {} }],
      },
    },
    operations: {
      o: {
        action: "send",
        security: [
          { $ref: "#/components/securitySchemes/o" },
          { $ref: "#/components/securitySchemes/missing" },
          { $ref: "#/components/securitySchemes/o/flows" },
          { $ref: "#/components/securitySchemes/key" },
        ],
      },
    },
    components: {
      schemas: { X: { type: "string" } },
      securitySchemes: {
        o: { type: "oauth2", scopes: ["read", "write"], flows: { implicit: { availableScopes: { read: "r" } } } },
        key: { type: "httpApiKey", scopes: [] },
        none: { type: "oauth2", flows: {} },
      },
    },
  })

  it("AsyncAPI 3: `$ref`s into components.securitySchemes, scopes among the flows' available scopes", () => {
    expect(run(operationSecurityDefined, async3Document)).toEqual([
      '/components/securitySchemes/o/scopes/1 Scope "write" is not defined in the flows of the security scheme',
      '/operations/o/security/2^ Reference "#/components/securitySchemes/o/flows" does not point into "#/components/securitySchemes"',
    ])
    expect(run(serverSecurityDefined, async3Document)).toEqual([
      '/servers/s/security/0^ Reference "#/components/schemas/X" does not point into "#/components/securitySchemes"',
      '/servers/s/security/1/scopes/0 Scope "q" is not defined in the flows of the security scheme',
    ])
    const required = async3({
      operations: { o: { action: "send", security: [{ $ref: "#/components/securitySchemes/none" }] } },
      components: { securitySchemes: { none: { type: "oauth2", flows: {} } } },
    })
    expect(run(operationSecurityDefined, required, { options: { requireScopes: true } })).toEqual([
      "/components/securitySchemes/none^ Security scheme lists no scopes",
    ])
    expect(
      redocly(operationSecurityDefined, required, { facets: ["scopes"], options: { requireScopes: true } }),
    ).toEqual(["/components/securitySchemes/none^ The security scheme must list at least one scope."])
  })

  it("AsyncAPI 3 under Redocly: unresolved `$ref`s, the written `$ref`", () => {
    expect(redocly(operationSecurityDefined, async3Document, { facets: ["scheme", "scopes"] })).toEqual([
      '/components/securitySchemes/o/scopes/1 The "write" scope is not defined in the available scopes of the security scheme flows.',
      "/operations/o/security/1^ There is no `missing` security scheme defined.",
      "/operations/o/security/2^ Security scheme `$ref` must point to `#/components/securitySchemes`.",
      '/servers/s/security/1/scopes/0 The "q" scope is not defined in the available scopes of the security scheme flows.',
    ])
    // an external `$ref` as written (`schemes.yaml#/Key`) is not checked for where it points
    expect(redocly(serverSecurityDefined, async3Document, { facets: ["server"], writtenRef })).toEqual([])
    expect(redocly(serverSecurityDefined, async3Document, { facets: ["server"], writtenRef: external })).toEqual([])
  })

  it("checks its options", () => {
    expect(() => run(operationSecurityDefined, openapi, { options: { requireScopes: 1 } })).toThrow(
      '"requireScopes" must be a boolean',
    )
  })
})
