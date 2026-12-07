import { describe, expect, it } from "vite-plus/test"
import { REDOCLY, run } from "../../native-c4c-support.ts"
import { channelsKebabCase, noChannelTrailingSlash } from "../../../../src/rules/native/asyncapi/channels.ts"
import { asyncApiRules } from "../../../../src/rules/native/asyncapi/registry.ts"
import { serverSecurityDefined } from "../../../../src/rules/native/asyncapi/security.ts"

const info = { title: "t", version: "1" }

const v2 = {
  asyncapi: "2.6.0",
  info,
  channels: {
    "/": {},
    "a/b/": {},
    "Bad_Name/{id}": {},
    "ok.name:{id}/x": { $ref: "#/components/channels/Shared" },
    "lost/": { $ref: "#/components/channels/Gone" },
  },
  components: { channels: { Shared: {}, "Extra/": {}, Twice: { $ref: "#/components/channels/Shared" } } },
}

const v3 = {
  asyncapi: "3.0.0",
  info,
  channels: {
    a: { address: "users/" },
    b: { address: null },
    c: { address: "Users_Created" },
    d: { $ref: "#/components/channels/e" },
  },
  components: { channels: { e: { address: "/" } } },
}

describe("no-channel-trailing-slash", () => {
  it("2.x natively: keys of the root channels", () => {
    expect(run(noChannelTrailingSlash, v2)).toEqual([
      '/channels/a/b/ Channel address "a/b/" ends with a slash (key)',
      '/channels/lost/ Channel address "lost/" ends with a slash (key)',
    ])
  })

  it("2.x Redocly: every channel once, at the place its reference resolves to", () => {
    expect(run(noChannelTrailingSlash, v2, REDOCLY)).toEqual([
      "/channels/a/b/ `a/b/` should not have a trailing slash. (key)",
      "/components/channels/Extra/ `Extra/` should not have a trailing slash. (key)",
    ])
  })

  it("3.x: the address (natively at the member, Redocly on the channel's key)", () => {
    expect(run(noChannelTrailingSlash, v3)).toEqual(['/channels/a/address Channel address "users/" ends with a slash'])
    expect(run(noChannelTrailingSlash, v3, REDOCLY)).toEqual([
      "/channels/a `users/` should not have a trailing slash. (key)",
    ])
  })
})

describe("channels-kebab-case", () => {
  it("segments split at `/`, `.` and `:`; parameters allowed", () => {
    expect(run(channelsKebabCase, v2)).toEqual([
      '/channels/Bad_Name/{id} Channel address "Bad_Name/{id}" is not kebab-case (key)',
    ])
    expect(run(channelsKebabCase, v2, REDOCLY)).toEqual([
      "/channels/Bad_Name/{id} `Bad_Name/{id}` does not use kebab-case. (key)",
      "/components/channels/Extra/ `Extra/` does not use kebab-case. (key)",
    ])
    expect(run(channelsKebabCase, v3)).toEqual([
      '/channels/c/address Channel address "Users_Created" is not kebab-case',
    ])
  })
})

const schemes = {
  apiKey: { type: "apiKey", in: "user" },
  oauth: {
    type: "oauth2",
    flows: { implicit: { authorizationUrl: "https://a", scopes: { read: "r" }, availableScopes: { read: "r" } } },
  },
  alias: { $ref: "#/components/securitySchemes/oauth" },
  empty: null,
}

const writtenOther = (path: readonly unknown[]) =>
  path.join("/") === "servers/s/security/3" ? { source: "a.yaml", path: [], ref: "./other.yaml#/x" } : undefined

describe("server-security-defined", () => {
  const async2 = {
    asyncapi: "2.6.0",
    info,
    servers: {
      s: {
        url: "x",
        protocol: "http",
        security: [
          { apiKey: [] },
          { missing: [] },
          { oauth: ["read", "write", 1] },
          { alias: ["x"] },
          "bad",
          { empty: [] },
        ],
      },
      none: { url: "x", protocol: "http" },
    },
    channels: {},
    components: { securitySchemes: schemes, servers: { c: { url: "x", protocol: "http", security: [{ nope: [] }] } } },
  }

  it("2.x natively: undefined schemes and unknown OAuth2 scopes on every server", () => {
    expect(run(serverSecurityDefined, async2)).toEqual([
      '/servers/s/security/1/missing Security scheme "missing" is not defined',
      '/servers/s/security/2/oauth/1 Scope "write" is not defined in the security scheme; declared: "read"',
      '/servers/s/security/2/oauth/2 Scope 1 is not defined in the security scheme; declared: "read"',
      '/servers/s/security/3/alias/0 Scope "x" is not defined in the security scheme; declared: "read"',
      '/components/servers/c/security/0/nope Security scheme "nope" is not defined',
    ])
  })

  it("2.x Redocly: schemes not defined, on the requirement's key", () => {
    expect(run(serverSecurityDefined, async2, REDOCLY)).toEqual([
      "/servers/s/security/1/missing There is no `missing` security scheme defined. (key)",
      "/servers/s/security/5/empty There is no `empty` security scheme defined. (key)",
      "/components/servers/c/security/0/nope There is no `nope` security scheme defined. (key)",
    ])
  })

  const async3 = {
    asyncapi: "3.0.0",
    info,
    servers: {
      s: {
        host: "x",
        protocol: "http",
        security: [
          { $ref: "#/components/securitySchemes/apiKey" },
          { $ref: "#/components/securitySchemes/missing" },
          { $ref: "#/components/servers/other" },
          { $ref: "other.yaml#/x" },
          { type: "oauth2", flows: { implicit: { availableScopes: { read: "r" } } }, scopes: ["read", "write"] },
        ],
      },
      plain: { host: "x", protocol: "http" },
    },
    components: { securitySchemes: schemes, servers: { other: { host: "y", protocol: "http" } } },
  }

  it("3.x natively: references that do not resolve, inline scopes", () => {
    expect(run(serverSecurityDefined, async3)).toEqual([
      '/servers/s/security/4/scopes/1 Scope "write" is not defined in the security scheme; declared: "read"',
      '/servers/s/security/1 Reference "#/components/securitySchemes/missing" does not resolve',
      '/servers/s/security/3 Reference "other.yaml#/x" does not resolve',
    ])
  })

  it("3.x Redocly: references outside securitySchemes and undefined schemes, as written", () => {
    expect(run(serverSecurityDefined, async3, REDOCLY, { writtenRef: writtenOther })).toEqual([
      "/servers/s/security/1 There is no `missing` security scheme defined. (key)",
      "/servers/s/security/2 Security scheme `$ref` must point to `#/components/securitySchemes`. (key)",
      "/servers/s/security/3 There is no `x` security scheme defined. (key)",
    ])
  })
})

describe("server-security-defined: a scheme without scopes", () => {
  it("says the scheme declares none", () => {
    const doc = {
      asyncapi: "2.6.0",
      info,
      servers: { s: { url: "x", protocol: "http", security: [{ o: ["read"] }] } },
      channels: {},
      components: { securitySchemes: { o: { type: "oauth2", flows: {} } } },
    }
    expect(run(serverSecurityDefined, doc)).toEqual([
      '/servers/s/security/0/o/0 Scope "read" is not defined in the security scheme; it declares no scopes',
    ])
  })
})

describe("registry", () => {
  it("lists the AsyncAPI rules of C4c (parser-js's six are C11's)", () => {
    expect(Object.keys(asyncApiRules).sort()).toEqual([
      "channels-kebab-case",
      "no-channel-trailing-slash",
      "server-security-defined",
    ])
    for (const implementation of Object.values(asyncApiRules)) {
      expect(() => implementation.create({ profile: "native", options: { x: 1 }, facets: [null] })).toThrow()
      const rule = implementation.create({ profile: "native", options: {}, facets: [null] })
      expect(rule.tree).toBeDefined()
      expect(rule.on).toBeUndefined()
    }
  })
})
