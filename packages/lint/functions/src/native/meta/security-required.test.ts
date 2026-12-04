import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { operationSecurityRequired } from "./security-required.ts"

const openapi = (rest: Record<string, unknown> = {}) =>
  oas3({
    paths: {
      "/open": { get: {}, post: { security: [] }, delete: null },
      "/ref": { $ref: "#/components/x-item" },
    },
    components: { "x-item": { put: {} } },
    "x-webhooks": { hook: { post: {}, put: { security: [{ k: [] }] } } },
    ...rest,
  })

describe("operation-security-required", () => {
  it("natively: an operation without security in an API without security", () => {
    expect(run(operationSecurityRequired, openapi())).toEqual([
      "/components/x-item/put^ Operation has no `security`, and the API has none.",
      "/paths/~1open/delete^ Operation has no `security`, and the API has none.",
      "/paths/~1open/get^ Operation has no `security`, and the API has none.",
    ])
    expect(run(operationSecurityRequired, openapi({ security: [] }))).toEqual([])
    expect(run(operationSecurityRequired, oas3())).toEqual([])
  })

  it("`exceptions` by path and method", () => {
    const options = { exceptions: [{ path: "/open", methods: ["GET"] }, { path: "/ref" }] }
    expect(run(operationSecurityRequired, openapi(), { options })).toEqual([
      "/paths/~1open/delete^ Operation has no `security`, and the API has none.",
    ])
    expect(
      run(operationSecurityRequired, openapi(), { options: { exceptions: [{ path: "/open" }, { path: "/ref" }] } }),
    ).toEqual([])
    expect(() => run(operationSecurityRequired, openapi(), { options: { exceptions: [{ methods: [] }] } })).toThrow(
      '"exceptions" must be an array of { path, methods } objects',
    )
    expect(() =>
      run(operationSecurityRequired, openapi(), { options: { exceptions: [{ path: "/", methods: [1] }] } }),
    ).toThrow("must be an array")
  })

  it("Redocly's message, `x-webhooks` under its facet", () => {
    expect(redocly(operationSecurityRequired, openapi())).toEqual([
      "/components/x-item/put^ Every operation should have security defined on it or on the root level.",
      "/paths/~1open/delete^ Every operation should have security defined on it or on the root level.",
      "/paths/~1open/get^ Every operation should have security defined on it or on the root level.",
      "/x-webhooks/hook/post^ Every operation should have security defined on it or on the root level.",
    ])
    const options = { exceptions: [{ path: "hook" }] }
    expect(redocly(operationSecurityRequired, openapi(), { options })).not.toContain(
      "/x-webhooks/hook/post^ Every operation should have security defined on it or on the root level.",
    )
    expect(redocly(operationSecurityRequired, oas3({ "x-webhooks": { h: { post: "x" } } }))).toEqual([])
  })

  it("AsyncAPI 2: secured by itself, a trait, or every server it runs on", () => {
    const document = async2({
      servers: { safe: { url: "u", protocol: "p", security: [{ k: [] }] }, open: { url: "u", protocol: "p" } },
      channels: {
        a: { subscribe: {}, publish: { traits: [{ $ref: "#/components/operationTraits/t" }] } },
        b: { servers: ["safe"], subscribe: {} },
        c: { servers: ["gone"], publish: {} },
        d: { $ref: "#/components/channels/d" },
      },
      components: {
        operationTraits: { t: { security: [{ k: [] }] } },
        channels: { d: { subscribe: { security: [{ k: [] }] }, publish: {} } },
      },
    })
    expect(run(operationSecurityRequired, document)).toEqual([
      "/channels/a/subscribe^ Operation has no `security`, and not every server it uses has one.",
      "/channels/c/publish^ Operation has no `security`, and not every server it uses has one.",
      "/components/channels/d/publish^ Operation has no `security`, and not every server it uses has one.",
    ])
    expect(redocly(operationSecurityRequired, async2({ channels: { a: { subscribe: {} } } }))).toEqual([
      "/channels/a/subscribe^ Every operation should have security defined on it.",
    ])
    expect(run(operationSecurityRequired, async2({ channels: [] }))).toEqual([])
  })

  it("AsyncAPI 3: the channel's servers, else all of them", () => {
    const document = async3({
      servers: {
        safe: { host: "h", protocol: "p", security: [{ type: "httpApiKey" }] },
        open: { host: "h", protocol: "p" },
      },
      channels: { onlySafe: { servers: [{ $ref: "#/servers/safe" }] }, any: {} },
      operations: {
        a: { action: "send", channel: { $ref: "#/channels/onlySafe" } },
        b: { action: "send", channel: { $ref: "#/channels/any" } },
        c: { action: "send", channel: { $ref: "#/channels/any" }, security: [{ type: "httpApiKey" }] },
        d: { $ref: "#/components/operations/d" },
        e: "x",
      },
      components: { operations: { d: { action: "send" } } },
    })
    expect(run(operationSecurityRequired, document)).toEqual([
      "/operations/b^ Operation has no `security`, and not every server it uses has one.",
      "/operations/d^ Operation has no `security`, and not every server it uses has one.",
    ])
    const mapRef = async3({
      operations: { $ref: "#/components/operations" },
      components: { operations: { x: { action: "send" } } },
    })
    expect(run(operationSecurityRequired, mapRef)).toEqual([
      "/components/operations/x^ Operation has no `security`, and not every server it uses has one.",
    ])
    expect(run(operationSecurityRequired, async3())).toEqual([])
  })
})
