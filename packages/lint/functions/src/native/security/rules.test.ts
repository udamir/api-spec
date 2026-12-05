import { describe, expect, it } from "vite-plus/test"
import { oas2, oas3, run } from "../../../test/native-meta-support.ts"
import { adminSecurityUnique, readRestricted, writeRestricted } from "./operations.ts"
import { concerningUrlParameter, noCredentialsInUrl, noNumericIds } from "./parameters.ts"
import { securityRules } from "./registry.ts"
import { inventoryAccess, inventoryEnvironment, noServerHttp } from "./servers.ts"

describe("parameter rules", () => {
  const doc = oas3({
    paths: {
      "/u/{userId}": {
        parameters: [{ name: "userId", in: "path", schema: { type: "integer" } }],
        get: {
          parameters: [
            { name: "id", in: "query", schema: { $ref: "#/components/schemas/Int" } },
            { name: "paid", in: "query", schema: { type: "integer" } },
            { name: "item-id", in: "query", schema: { type: ["string", "null"] } },
            { name: "access_token", in: "query", schema: { type: "string" } },
            { name: "X-Api-Key", in: "header" },
            { name: "redirect", in: "query" },
            { in: "query" },
            { name: "token" },
          ],
        },
      },
    },
    components: { schemas: { Int: { type: ["integer", "null"] } } },
  })

  it("no-numeric-ids", () => {
    expect(run(noNumericIds, doc)).toEqual([
      '/paths/~1u~1{userId}/get/parameters/0/schema Parameter "id" is an integer; use a random id such as a UUID',
      '/paths/~1u~1{userId}/parameters/0/schema/type Parameter "userId" is an integer; use a random id such as a UUID',
    ])
    const swagger = oas2({ paths: { "/a": { get: { parameters: [{ name: "id", in: "path", type: "integer" }] } } } })
    expect(run(noNumericIds, swagger)).toEqual([
      '/paths/~1a/get/parameters/0/type Parameter "id" is an integer; use a random id such as a UUID',
    ])
    expect(run(noNumericIds, doc, { options: { pattern: "(?:id|Id)$" } })).toHaveLength(3)
    expect(run(noNumericIds, doc, { options: { pattern: "ID$", ignoreCase: true } })).toHaveLength(3)
    expect(noNumericIds.pins).toEqual({ vacuum: { pattern: "id$", ignoreCase: true } })
    expect(() => run(noNumericIds, doc, { options: { pattern: "(" } })).toThrow(
      '"pattern" must be a regular expression',
    )
    expect(() => run(noNumericIds, doc, { options: { pattern: 1 } })).toThrow('"pattern" must be a regular expression')
  })

  it("no-credentials-in-url and concerning-url-parameter", () => {
    expect(run(noCredentialsInUrl, doc)).toEqual([
      '/paths/~1u~1{userId}/get/parameters/3/name Query parameter "access_token" looks like a credential',
    ])
    expect(run(concerningUrlParameter, doc)).toEqual([
      '/paths/~1u~1{userId}/get/parameters/5/name Parameter "redirect" takes a URL; check it against server-side request forgery',
    ])
  })
})

describe("operation rules", () => {
  const doc = oas3({
    security: [{}],
    paths: {
      "/pets": {
        get: {},
        post: { security: [] },
        put: { security: [{ key: [] }, {}] },
        patch: {},
        delete: { security: "x" },
      },
      "/admin/pets": { post: { security: [{ key: [] }, "x"] }, get: { security: [{ admin: [] }] } },
    },
  })

  it("write-restricted: allows anonymous access unless strict", () => {
    expect(run(writeRestricted, doc)).toEqual([
      '/paths/~1pets/delete Operation "delete /pets" has no security requirement',
      '/paths/~1pets/post Operation "post /pets" has an empty "security"',
    ])
    expect(run(writeRestricted, doc, { alias: "owasp-protection-global-unsafe-strict" })).toEqual([
      '/paths/~1pets/delete Operation "delete /pets" has no security requirement',
      '/paths/~1pets/post Operation "post /pets" has an empty "security"',
      '/paths/~1pets/put/security/1 Operation "put /pets" allows anonymous access',
      '/security/0 Operation "patch /pets" allows anonymous access',
    ])
  })

  it("read-restricted: the root's requirements count, an empty root list too", () => {
    expect(run(readRestricted, doc)).toEqual([])
    expect(run(readRestricted, oas3({ security: [], paths: { "/a": { get: {} } } }))).toEqual([
      '/paths/~1a/get Operation "get /a" has an empty "security"',
    ])
    expect(run(readRestricted, oas3({ paths: { "/a": { get: {} } } }), { options: { methods: ["post"] } })).toEqual([])
  })

  it("admin-security-unique", () => {
    expect(run(adminSecurityUnique, doc)).toEqual([
      '/paths/~1admin~1pets/post/security/0 Admin operation "post /admin/pets" has the same security requirement as a non-admin operation',
    ])
    expect(run(adminSecurityUnique, doc, { options: { adminUrl: "/nothing" } })).toEqual([])
    const callback = oas3({ components: { callbacks: { c: { "{$url}": { post: { security: [{ key: [] }] } } } } } })
    expect(run(adminSecurityUnique, callback)).toEqual([])
  })
})

describe("server rules", () => {
  const doc = oas3({
    servers: [
      { url: "http://api.test", description: "Production", "x-internal": false },
      { url: "https://{host}", description: "the main one" },
      { url: "/relative" },
      { description: "local" },
      { url: "WSS://x.test", description: "staging", "x-internal": true },
    ],
    paths: { "/a": { servers: [{ url: "http://a.test" }] } },
  })

  it("no-server-http: every server, and 2.0 schemes", () => {
    expect(run(noServerHttp, doc)).toEqual([
      '/paths/~1a/servers/0/url Server URL "http://a.test" does not use "https" or "wss"',
      '/servers/0/url Server URL "http://api.test" does not use "https" or "wss"',
    ])
    expect(run(noServerHttp, oas2({ schemes: ["https", "http", 1] }))).toEqual([
      '/schemes/1 Scheme "http" is not "https" or "wss"',
    ])
    expect(run(noServerHttp, oas2())).toEqual([])
  })

  it("the inventory of the root servers", () => {
    expect(run(inventoryAccess, doc)).toEqual([
      '/servers/1/x-internal Server "https://{host}" has no "x-internal"',
      '/servers/2/x-internal Server "/relative" has no "x-internal"',
      '/servers/3/x-internal Server "" has no "x-internal"',
    ])
    expect(run(inventoryEnvironment, doc)).toEqual([
      '/servers/1/description Server "https://{host}" has a "description" that names no environment',
      '/servers/2/description Server "/relative" has no "description" that names its environment',
    ])
    expect(run(inventoryEnvironment, doc, { options: { environments: ["main"] } })).toHaveLength(4)
  })
})

describe("the registry", () => {
  it("has the 33 pack rules, native profile only", () => {
    expect(Object.keys(securityRules)).toHaveLength(33)
    for (const implementation of Object.values(securityRules)) expect(implementation.profiles).toEqual(["native"])
  })

  it("rejects unknown options", () => {
    expect(() => run(noServerHttp, oas2(), { options: { nope: 1 } })).toThrow('"nope" is not an option of this rule')
  })
})
