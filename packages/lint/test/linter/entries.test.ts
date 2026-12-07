import { describe, expect, it } from "vite-plus/test"
import { operationEntries, operationMap, referencedPointers } from "../../src/linter/entries.ts"

const OPENAPI = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: {
    "/pets": {
      get: {
        operationId: "listPets",
        responses: { "200": { $ref: "#/components/responses/Pets" } },
      },
      post: { responses: { "201": { description: "created" } } },
    },
  },
  components: {
    responses: {
      Pets: {
        description: "pets",
        content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Pet" } } } },
      },
    },
    schemas: {
      Pet: {
        type: "object",
        properties: { owner: { $ref: "#/components/schemas/Owner" }, self: { $ref: "#/components/schemas/Pet" } },
      },
      Owner: { type: "object", properties: { file: { $ref: "other.yaml#/Owner" }, bad: { $ref: 1 } } },
    },
  },
}

describe("operationEntries", () => {
  it("lists the operations with name, method and path", () => {
    const operations = operationEntries(OPENAPI)
    expect(operations).toEqual([
      { id: "/paths/~1pets/get", pointer: "/paths/~1pets/get", name: "listPets", method: "get", path: "/pets" },
      { id: "/paths/~1pets/post", pointer: "/paths/~1pets/post", name: undefined, method: "post", path: "/pets" },
    ])
    expect(operationMap(operations)).toEqual({
      "/paths/~1pets/get": ["/paths/~1pets/get"],
      "/paths/~1pets/post": ["/paths/~1pets/post"],
    })
  })

  it("AsyncAPI 3 operations by key, none for a document without operations", () => {
    const asyncapi = {
      asyncapi: "3.0.0",
      info: { title: "t", version: "1" },
      channels: { c: { address: "c" } },
      operations: { onC: { action: "receive", channel: { $ref: "#/channels/c" } } },
    }
    expect(operationEntries(asyncapi).map((op) => [op.id, op.name, op.method])).toEqual([
      ["/operations/onC", "onC", undefined],
    ])
    expect(operationEntries({ foo: 1 })).toEqual([])
  })
})

describe("referencedPointers", () => {
  it("follows local references transitively, once each", () => {
    expect(referencedPointers(OPENAPI, "/paths/~1pets/get")).toEqual([
      "/paths/~1pets/get",
      "/components/responses/Pets",
      "/components/schemas/Pet",
      "/components/schemas/Owner",
    ])
  })

  it("a missing pointer has no references", () => {
    expect(referencedPointers(OPENAPI, "/nothing")).toEqual(["/nothing"])
  })

  it("a shared object is walked once", () => {
    const shared = { $ref: "#/b" }
    expect(referencedPointers({ a: { x: shared, y: shared }, b: {} }, "/a")).toEqual(["/a", "/b"])
  })
})
