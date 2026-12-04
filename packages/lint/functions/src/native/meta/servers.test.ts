import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas2, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { noEmptyServers, noServerExampleCom, noServerTrailingSlash } from "./servers.ts"

describe("no-empty-servers", () => {
  it("natively: OpenAPI 3 and AsyncAPI", () => {
    expect(run(noEmptyServers, oas3())).toEqual(["/servers^ API has no `servers`."])
    expect(run(noEmptyServers, oas3({ servers: [] }))).toEqual(["/servers^ API `servers` must be a non-empty array."])
    expect(run(noEmptyServers, oas3({ servers: [{ url: "/" }] }))).toEqual([])
    expect(run(noEmptyServers, async2({ servers: {} }))).toEqual([
      "/servers^ API `servers` must be a non-empty object.",
    ])
    expect(run(noEmptyServers, async3())).toEqual(["/servers^ API has no `servers`."])
    expect(run(noEmptyServers, oas2())).toEqual([])
  })

  it("Redocly: OpenAPI 3 only, a missing list at `openapi`", () => {
    expect(redocly(noEmptyServers, oas3())).toEqual(["/openapi^ Servers must be present."])
    expect(redocly(noEmptyServers, oas3({ servers: {} }))).toEqual(["/servers^ Servers must be a non-empty array."])
    expect(redocly(noEmptyServers, oas3({ servers: [{ url: "/" }] }))).toEqual([])
    expect(redocly(noEmptyServers, oas2())).toEqual([])
    expect(redocly(noEmptyServers, async2())).toEqual([])
  })
})

const servers = oas3({
  servers: [{ url: "https://api.example.com/v1/" }, { url: "http://localhost:3000" }, { url: "/" }, { url: 7 }],
  paths: {
    "/p": {
      servers: [{ url: "https://example.com/" }],
      get: { servers: [{ url: "https://notexample.com" }] },
    },
  },
  "x-webhooks": {
    hook: { servers: [{ url: "https://example.com/" }], post: { servers: [{ url: "http://localhost/" }] } },
  },
})

describe("no-server-example.com", () => {
  it("natively: the API's own servers, `hosts` (example.com by default)", () => {
    expect(run(noServerExampleCom, servers)).toEqual([
      '/servers/0/url Server `url` "https://api.example.com/v1/" points to example.com.',
    ])
    expect(run(noServerExampleCom, servers, { options: { hosts: ["example.com", "localhost"] } })).toEqual([
      '/servers/0/url Server `url` "https://api.example.com/v1/" points to example.com.',
      '/servers/1/url Server `url` "http://localhost:3000" points to localhost.',
    ])
    expect(run(noServerExampleCom, oas2({ host: "example.com" }))).toEqual([
      '/host Server `host` "example.com" points to example.com.',
    ])
    expect(run(noServerExampleCom, async3({ servers: { s: { host: "example.com:1883", protocol: "mqtt" } } }))).toEqual(
      ['/servers/s/host Server `host` "example.com:1883" points to example.com.'],
    )
    expect(
      run(noServerExampleCom, async2({ components: { servers: { s: { url: "example.com", protocol: "p" } } } })),
    ).toEqual([])
  })

  it("Redocly: every Server object, example.com and localhost", () => {
    expect(redocly(noServerExampleCom, servers)).toEqual([
      "/paths/~1p/servers/0/url Server `url` should not point to example.com or localhost.",
      "/servers/0/url Server `url` should not point to example.com or localhost.",
      "/servers/1/url Server `url` should not point to example.com or localhost.",
      "/x-webhooks/hook/post/servers/0/url Server `url` should not point to example.com or localhost.",
      "/x-webhooks/hook/servers/0/url Server `url` should not point to example.com or localhost.",
    ])
  })

  it("checks its options", () => {
    expect(() => run(noServerExampleCom, oas3(), { options: { hosts: "example.com" } })).toThrow(
      '"hosts" must be an array of strings',
    )
  })
})

describe("no-server-trailing-slash", () => {
  it("natively: every Server object (`scope: all`), OpenAPI 2.0's host, AsyncAPI 3's host and pathname", () => {
    expect(run(noServerTrailingSlash, servers)).toEqual([
      '/paths/~1p/servers/0/url Server `url` "https://example.com/" must not end with a slash.',
      '/servers/0/url Server `url` "https://api.example.com/v1/" must not end with a slash.',
    ])
    expect(run(noServerTrailingSlash, servers, { options: { scope: "root" } })).toEqual([
      '/servers/0/url Server `url` "https://api.example.com/v1/" must not end with a slash.',
    ])
    expect(run(noServerTrailingSlash, oas2({ host: "a.b/" }))).toEqual([
      '/host Server `host` "a.b/" must not end with a slash.',
    ])
    const document = async3({
      servers: { s: { host: "a.b/", pathname: "/v1/", protocol: "mqtt" }, t: { host: "c", pathname: "/" } },
    })
    expect(run(noServerTrailingSlash, document)).toEqual([
      '/servers/s/host Server `host` "a.b/" must not end with a slash.',
      '/servers/s/pathname Server `pathname` "/v1/" must not end with a slash.',
    ])
  })

  it("Redocly: every Server object of OpenAPI 3", () => {
    expect(redocly(noServerTrailingSlash, servers)).toEqual([
      "/paths/~1p/servers/0/url Server `url` should not have a trailing slash.",
      "/servers/0/url Server `url` should not have a trailing slash.",
      "/x-webhooks/hook/post/servers/0/url Server `url` should not have a trailing slash.",
      "/x-webhooks/hook/servers/0/url Server `url` should not have a trailing slash.",
    ])
  })
})
