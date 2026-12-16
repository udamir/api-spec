import { describe, expect, it } from "vite-plus/test"
import { serverUrlHttps } from "../../../../src/native/security/servers/url-https.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3, operation } from "../documents.ts"

const insecure = (path: string, url: string) => ({
  code: "server-url-https",
  message: `Server URL "${url}" does not use https`,
  path,
  severity: 0,
})

const LOCAL = [{ url: "http://localhost:8080/v1" }, { url: "http://127.0.0.1" }, { url: "http://user@[::1]:3000/" }]

describe("server-url-https", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(serverUrlHttps)
  })

  it.each(OPENAPI_3)("reports servers without https in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      servers: [
        { url: "http://api.example.com" },
        {
          url: "{scheme}://{host}/v1",
          variables: { scheme: { default: "http" }, host: { default: "api.example.com" } },
        },
        { url: "ws://{unknown}/events" },
        { url: "https://api.example.com" },
        { url: "/relative" },
        { description: "no url" },
      ],
      paths: {
        "/pets": {
          servers: [{ url: "http://pets.example.com" }],
          get: operation({ servers: [{ url: "HTTP://get.example.com" }] }),
        },
      },
    })
    expect(await lintWith(serverUrlHttps, text)).toEqual([
      insecure("paths./pets.get.servers.0.url", "HTTP://get.example.com"),
      insecure("paths./pets.servers.0.url", "http://pets.example.com"),
      insecure("servers.0.url", "http://api.example.com"),
      insecure("servers.1.url", "http://api.example.com/v1"),
      insecure("servers.2.url", "ws://{unknown}/events"),
    ])
  })

  it.each(OPENAPI_3)("accepts https and wss servers in OpenAPI %s", async (version) => {
    const text = oas3(version, { servers: [{ url: "https://api.example.com" }, { url: "wss://api.example.com" }] })
    expect(await lintWith(serverUrlHttps, text)).toEqual([])
  })

  it("reports local servers unless allowLocal is set", async () => {
    const text = oas3("3.1.0", { servers: [...LOCAL, { url: "http://localhost.example.com" }] })
    expect((await lintWith(serverUrlHttps, text)).map((result) => result.path)).toEqual([
      "servers.0.url",
      "servers.1.url",
      "servers.2.url",
      "servers.3.url",
    ])
    expect(await lintWith(serverUrlHttps, text, { options: { allowLocal: true } })).toEqual([
      insecure("servers.3.url", "http://localhost.example.com"),
    ])
  })

  it("checks the schemes of Swagger 2.0", async () => {
    const text = oas2({ host: "api.example.com", basePath: "/v1", schemes: ["http", "https", "ws", 1] })
    expect(await lintWith(serverUrlHttps, text)).toEqual([
      insecure("schemes.0", "http://api.example.com/v1"),
      insecure("schemes.2", "ws://api.example.com/v1"),
    ])
    expect(await lintWith(serverUrlHttps, oas2({ schemes: ["https"] }))).toEqual([])
    expect(await lintWith(serverUrlHttps, oas2({}))).toEqual([])
    expect(await lintWith(serverUrlHttps, oas2({ schemes: ["http"] }))).toEqual([insecure("schemes.0", "http://")])
    const local = oas2({ host: "localhost:8080", schemes: ["http"] })
    expect(await lintWith(serverUrlHttps, local, { options: { allowLocal: true } })).toEqual([])
  })
})
