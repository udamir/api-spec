// Malformed and unusual documents: the model never throws and skips what is not where the tree expects it.

import { describe, expect, it } from "vite-plus/test"
import { at } from "./load.ts"
import { inputFields, outputFields, typeOf } from "../../src/model/helpers.ts"
import { buildModel } from "../../src/model/model.ts"
import { Node } from "../../src/model/node.ts"
import { openapi3Tree } from "../../src/kinds/index.ts"

describe("malformed OpenAPI documents", () => {
  const model = buildModel({
    openapi: "3.0.0",
    paths: Object.assign(Object.create({ "/inherited": { get: {} } }) as object, {
      "/a": {
        parameters: ["not a parameter", { in: "query" }],
        get: {
          parameters: [{ name: "q", in: "query" }],
          requestBody: { content: { "application/json": "not a media type", "text/plain": {} } },
        },
        put: { responses: "not responses" },
      },
    }),
    components: { schemas: { A: { properties: { b: { $ref: "#/x-defs/B" } } } } },
    "x-defs": { B: { type: "string" } },
  })

  it("ignores inherited members and values of the wrong type", () => {
    expect(model.nodes("oas:PathItem").map((node) => node.pointer())).toEqual(["/paths/~1a"])
    const [get, put] = model.nodes("oas:Operation")
    expect([...inputFields(get!).keys()]).toEqual(["q"])
    expect(outputFields(get!).size).toBe(0)
    expect(outputFields(put!).size).toBe(0)
  })

  it("follows a reference to a place outside every position with the site's rule", () => {
    expect(at(model, "oas:Schema", "/x-defs/B").get("type")).toBe("string")
    expect(at(model, "oas:Reference", "/components/schemas/A/properties/b").get("type")).toBe("string")
  })

  it("answers properties of nodes without a position", () => {
    const stray = new Node({ property: () => undefined }, openapi3Tree("3.0"), {}, 0)
    expect(stray.parent()).toBeUndefined()
    const operation = buildModel({ openapi: "3.0.0", paths: { "/a": { get: {} } } }).nodes("oas:Operation")[0]!
    expect(operation.get("path")).toBe("/a")
  })

  it("names nothing at unnamed positions", () => {
    const doc = buildModel({
      openapi: "3.2.0",
      paths: {
        "/a": {
          get: {
            responses: {
              "200": {
                content: {
                  "multipart/mixed": {
                    prefixEncoding: [{}],
                    schema: { items: { $ref: "#/components/schemas/A" }, enum: [1.5] },
                  },
                },
              },
            },
          },
        },
      },
      components: { schemas: { A: {} } },
    })
    const content = "/paths/~1a/get/responses/200/content/multipart~1mixed"
    expect(at(doc, "oas:Encoding", `${content}/prefixEncoding/0`, "response").get("name")).toBeUndefined()
    expect(at(doc, "oas:Reference", `${content}/schema/items`, "response").get("name")).toBeUndefined()
    expect(at(doc, "oas:EnumValue", `${content}/schema/enum/0`, "response").get("type")).toBe("number")
    expect(doc.references().to(["nowhere"])).toEqual([])
  })
})

describe("malformed AsyncAPI documents", () => {
  it("returns no fields for operations without messages", () => {
    const model = buildModel({
      asyncapi: "3.0.0",
      operations: {
        a: { action: "send", reply: { address: {} } },
        b: { action: "receive", messages: ["not a message"] },
      },
    })
    const [a, b] = model.nodes("asyncapi:Operation")
    expect(outputFields(a!).size).toBe(0)
    expect(inputFields(a!).size).toBe(0)
    expect(inputFields(b!).size).toBe(0)
    expect(outputFields(b!).size).toBe(0)
  })
})

describe("malformed ProtoAPI documents", () => {
  const model = buildModel({
    protoapi: "0.1",
    services: {
      "a.S": {
        methods: {
          M: { request: { schema: { $ref: "#/components/messages/a.Empty" } }, response: {} },
          N: { request: { schema: { $ref: "#/components/messages/a.Missing" } } },
          O: { request: { schema: { $ref: "#/components/messages/a.Odd" } } },
        },
      },
    },
    components: {
      messages: {
        "a.Empty": { type: "object" },
        "a.Odd": { properties: { x: "not a field", y: { $ref: "#/components/messages/a.Missing" } } },
      },
    },
  })

  it("returns what it can", () => {
    const [m, n, o] = model.nodes("proto:Method")
    expect([...inputFields(o!).keys()]).toEqual(["y"])
    expect(inputFields(m!).size).toBe(0)
    expect(outputFields(m!).size).toBe(0)
    expect(inputFields(n!).size).toBe(0)
    expect(at(model, "proto:Message", "/components/messages/a.Odd").get("name")).toBe("Odd")
    expect(typeOf(at(model, "proto:Field", "/components/messages/a.Odd/properties/y"))).toBeUndefined()
    expect(model.references().isReferenced(["components", "messages", "a.Missing"])).toBe(true)
  })

  it("keeps external references out of the reference targets", () => {
    const external = buildModel({
      openapi: "3.0.0",
      components: { schemas: { A: { $ref: "other.yaml#/A" }, B: { $ref: "#/components/schemas/A" } } },
    })
    expect(external.references().all.map((ref) => ref.target)).toEqual([undefined, ["components", "schemas", "A"]])
    expect(external.references().isReferenced(["components", "schemas"])).toBe(true)
    expect(external.references().isReferenced([])).toBe(true)
    expect(external.references().isReferenced(["components", "schemas", "B"])).toBe(false)
  })
})
