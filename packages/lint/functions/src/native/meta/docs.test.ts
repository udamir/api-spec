import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { operationDescription, operationSummary, parameterDescription } from "./docs.ts"

const document = oas3({
  paths: {
    "/p": {
      parameters: [{ name: "a", in: "query" }, { $ref: "#/components/parameters/b" }],
      get: { summary: "S", description: "D", parameters: [{ name: "c", in: "query", description: "" }] },
      post: { summary: "", description: 0 },
      put: "x",
    },
  },
  components: { parameters: { b: { name: "b", in: "header", description: "B" }, d: { in: "query" } } },
  "x-webhooks": {
    hook: {
      parameters: [{ name: "h", in: "query" }, { $ref: "#/components/parameters/b" }, "x"],
      post: { parameters: [{ name: "i", in: "query", description: "I" }] },
    },
  },
})

describe("operation-description", () => {
  it("natively: OpenAPI and AsyncAPI operations", () => {
    expect(run(operationDescription, document)).toEqual([
      "/paths/~1p/post/description^ Operation has an empty description.",
    ])
    const channels = { c: { publish: { description: "P" }, subscribe: {} } }
    expect(run(operationDescription, async2({ channels }))).toEqual([
      "/channels/c/subscribe/description^ Operation has no description.",
    ])
    const operations = { o: { action: "send", channel: { $ref: "#/channels/c" } } }
    expect(run(operationDescription, async3({ channels: { c: {} }, operations }))).toEqual([
      "/operations/o/description^ Operation has no description.",
    ])
  })

  it("Redocly: OpenAPI only, with `x-webhooks`", () => {
    expect(redocly(operationDescription, document)).toEqual([
      "/paths/~1p/post/description^ Operation object `description` must be non-empty string.",
      "/x-webhooks/hook/post/description^ Operation object should contain `description` field.",
    ])
  })
})

describe("operation-summary", () => {
  it("natively and under Redocly", () => {
    expect(run(operationSummary, document)).toEqual(["/paths/~1p/post/summary^ Operation has an empty summary."])
    expect(redocly(operationSummary, document)).toEqual([
      "/paths/~1p/post/summary^ Operation object `summary` must be non-empty string.",
      "/x-webhooks/hook/post/summary^ Operation object should contain `summary` field.",
    ])
  })
})

describe("parameter-description", () => {
  it("natively: every Parameter of OpenAPI and AsyncAPI", () => {
    expect(run(parameterDescription, document)).toEqual([
      "/components/parameters/d/description^ Parameter has no description.",
      '/paths/~1p/get/parameters/0/description^ Parameter "c" has an empty description.',
      '/paths/~1p/parameters/0/description^ Parameter "a" has no description.',
    ])
    const channels = { "a/{id}": { parameters: { id: {} } } }
    expect(run(parameterDescription, async2({ channels }))).toEqual([
      "/channels/a~1{id}/parameters/id/description^ Parameter has no description.",
    ])
  })

  it("Redocly: at the parameter's key when missing, at the member when empty; inline `x-webhooks` parameters", () => {
    expect(redocly(parameterDescription, document)).toEqual([
      "/components/parameters/d^ Parameter object description must be present.",
      "/paths/~1p/get/parameters/0/description Parameter object description must be non-empty string.",
      "/paths/~1p/parameters/0^ Parameter object description must be present.",
      "/x-webhooks/hook/parameters/0^ Parameter object description must be present.",
    ])
  })
})
