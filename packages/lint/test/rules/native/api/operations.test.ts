import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../native-api-support.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const OPERATIONS = openapi("3.1.0", {
  paths: {
    "/a": {
      get: { responses: {} },
      post: { operationId: "", responses: {} },
      query: { responses: {} },
      put: {
        operationId: "a b",
        callbacks: { cb: { "{$url}": { post: { operationId: "a b", responses: {} } } } },
        responses: {},
      },
    },
    "/b": { $ref: "#/components/pathItems/B" },
  },
  webhooks: { hook: { post: { operationId: "dup", responses: {} } } },
  components: {
    pathItems: { B: { get: { operationId: "dup", responses: {} } } },
    callbacks: {
      Cb: { "{$x}": { post: { responses: {} } }, "{$y}": { $ref: "#/components/pathItems/B" } },
      Gone: { $ref: "#/components/callbacks/Missing" },
      Partial: { "{$a}": { $ref: "#/nowhere" }, "{$b}": { additionalOperations: { COPY: "not an operation" } } },
    },
  },
})

describe("operation-operationId", () => {
  it("natively: Spectral's operations of `paths` (eight methods), truthy", () => {
    expect(runNative(rule("operation-operationId"), OPERATIONS)).toMatchInlineSnapshot(`
      [
        "/paths//a/get/operationId@key Operation has no "operationId"",
        "/paths//a/post/operationId@key Operation has no "operationId"",
      ]
    `)
  })

  it("under Redocly: `Root > PathItem > Operation` (webhooks, component path items and callbacks)", () => {
    expect(runNative(rule("operation-operationId"), OPERATIONS, { profile: "redocly" })).toMatchInlineSnapshot(`
      [
        "/paths//a/get/operationId@key Operation object should contain \`operationId\` field.",
        "/paths//a/post/operationId@key Operation object \`operationId\` must be non-empty string.",
        "/components/callbacks/Cb/{$x}/post/operationId@key Operation object should contain \`operationId\` field.",
        "/components/callbacks/Cb/{$x}/post/operationId@key Operation object should contain \`operationId\` field.",
      ]
    `)
  })

  it("natively on AsyncAPI 2 operations; never under Redocly", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: { a: { publish: { message: {} }, subscribe: { operationId: "s", message: {} } } },
    }
    expect(runBoth(rule("operation-operationId"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/channels/a/publish/operationId@key Operation has no "operationId"",
        ],
        "redocly": [],
      }
    `)
    const async3 = { asyncapi: "3.0.0", info: { title: "t", version: "1" }, operations: { op: { action: "send" } } }
    expect(runNative(rule("operation-operationId"), async3)).toEqual([])
  })
})

describe("operation-operationId-unique", () => {
  it("reports repeats, Redocly at the member named by the id", () => {
    expect(runBoth(rule("operation-operationId-unique"), OPERATIONS)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/put/callbacks/cb/{$url}/post/operationId Operation ID "a b" is not unique",
          "/webhooks/hook/post/operationId Operation ID "dup" is not unique",
        ],
        "redocly": [
          "/paths//a/put/callbacks/cb/{$url}/post/a b Every operation must have a unique \`operationId\`.",
          "/webhooks/hook/post/dup Every operation must have a unique \`operationId\`.",
        ],
      }
    `)
  })

  it("natively on AsyncAPI 2", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: {
        a: { publish: { operationId: "x", message: {} } },
        b: { subscribe: { operationId: "x", message: {} } },
      },
    }
    expect(runBoth(rule("operation-operationId-unique"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/channels/b/subscribe/operationId Operation ID "x" is not unique",
        ],
        "redocly": [],
      }
    `)
  })
})

describe("operation-operationId-valid-in-url", () => {
  it("reports characters invalid in a URL", () => {
    expect(runBoth(rule("operation-operationId-valid-in-url"), OPERATIONS)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/put/operationId Operation ID "a b" contains characters that are not valid in a URL",
          "/paths//a/put/callbacks/cb/{$url}/post/operationId Operation ID "a b" contains characters that are not valid in a URL",
        ],
        "redocly": [
          "/paths//a/put/operationId Operation \`operationId\` should not have URL invalid characters.",
          "/paths//a/put/callbacks/cb/{$url}/post/operationId Operation \`operationId\` should not have URL invalid characters.",
        ],
      }
    `)
  })

  it("checks no AsyncAPI operation", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: { a: { publish: { operationId: "a b", message: {} } } },
    }
    expect(runBoth(rule("operation-operationId-valid-in-url"), doc)).toEqual({ native: [], redocly: [] })
  })
})

describe("x-webhooks (Redocly's vendor facet)", () => {
  const doc = openapi("3.0.3", {
    "x-webhooks": { hook: { post: { responses: {} } }, other: { get: { operationId: "o" } } },
  })

  it("is linted only with the facet under the Redocly profile", () => {
    expect(runNative(rule("operation-operationId"), doc, { profile: "redocly" })).toEqual([])
    expect(runNative(rule("operation-operationId"), doc, { profile: "redocly", facets: [null, "x-webhooks"] }))
      .toMatchInlineSnapshot(`
      [
        "/x-webhooks/hook/post/operationId@key Operation object should contain \`operationId\` field.",
      ]
    `)
  })

  it("is not linted in other versions", () => {
    const later = openapi("3.1.0", { "x-webhooks": { hook: { post: { responses: {} } } } })
    expect(runNative(rule("operation-operationId"), later, { profile: "redocly", facets: ["x-webhooks"] })).toEqual([])
  })
})
