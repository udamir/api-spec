import type { ModelNode } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { at, fixture } from "./load.ts"
import { inputFields, operationsOf, outputFields, typeOf } from "../../src/model/helpers.ts"
import { buildModel } from "../../src/model/model.ts"

const keys = (fields: ReadonlyMap<string, ModelNode>): string[] => [...fields.keys()]

describe("inputFields and outputFields", () => {
  it("OpenAPI 3.x: parameters, path-level overridden by the operation, and request body properties", () => {
    const model = buildModel(fixture("oas30.yaml"))
    const [list, create, callback, trace] = model.nodes("oas:Operation")
    expect(keys(inputFields(list!))).toEqual(["limit", "filter"])
    expect(inputFields(list!).get("limit")?.pointer()).toBe("/components/parameters/limit")
    expect(keys(outputFields(list!))).toEqual([])
    expect(keys(inputFields(create!))).toEqual([
      "limit",
      "name",
      "kind",
      "tag",
      "photo",
      "owner",
      "meta",
      "list",
      "file",
    ])
    expect(keys(outputFields(create!))).toEqual([])
    expect(keys(inputFields(callback!))).toEqual(["name", "kind", "tag", "photo", "owner", "meta", "list"])
    expect(keys(outputFields(trace!))).toEqual([])
  })

  it("OpenAPI 3.x: 2xx response bodies, through references, allOf and $ref next to keywords", () => {
    const model = buildModel({
      openapi: "3.1.0",
      paths: {
        "/a": {
          get: {
            responses: {
              "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Page" } } } },
              "2XX": { $ref: "#/components/responses/Other" },
              "404": { content: { "application/json": { schema: { properties: { error: {} } } } } },
            },
          },
        },
      },
      components: {
        responses: { Other: { content: { "text/plain": { schema: { properties: { other: {} } } } } } },
        schemas: {
          Page: {
            allOf: [{ $ref: "#/components/schemas/Base" }, { properties: { items: {}, total: true } }],
            properties: { next: {} },
          },
          Base: { $ref: "#/components/schemas/Root", properties: { kind: {} } },
          Root: { properties: { id: {}, next: {} }, allOf: [{ $ref: "#/components/schemas/Page" }] },
        },
      },
    })
    const op = model.nodes("oas:Operation")[0]!
    expect(keys(outputFields(op))).toEqual(["next", "kind", "id", "items", "other"])
    expect(keys(inputFields(op))).toEqual([])
  })

  it("OpenAPI 2.0: non-body parameters by name and the body schema's properties", () => {
    const model = buildModel(fixture("oas2.yaml"))
    const op = model.nodes("oas:Operation")[0]!
    expect(keys(inputFields(op))).toEqual(["id", "fields", "kind", "photo", "children", "tuple", "extra", "created"])
    expect(inputFields(op).get("id")?.pointer()).toBe("/paths/~1pets~1{id}/get/parameters/2")
    expect(keys(outputFields(op))).toEqual(["id", "kind", "photo", "children", "tuple", "extra", "created"])
  })

  it("AsyncAPI 2.x: received messages are input, sent messages output", () => {
    const model = buildModel(fixture("asyncapi2.yaml"))
    const [publish, subscribe, avro] = model.nodes("asyncapi:Operation")
    expect(keys(inputFields(publish!))).toEqual(["id", "email", "friends"])
    expect(keys(outputFields(publish!))).toEqual([])
    expect(keys(outputFields(subscribe!))).toEqual(["id", "email", "friends"])
    expect(keys(outputFields(avro!))).toEqual([])
  })

  it("AsyncAPI 3.x: a reply travels the other way", () => {
    const model = buildModel(fixture("asyncapi3.yaml"))
    const [receive, send, unknown] = model.nodes("asyncapi:Operation")
    expect(keys(inputFields(receive!))).toEqual(["id"])
    expect(keys(outputFields(receive!))).toEqual(["ok"])
    expect(keys(inputFields(send!))).toEqual(["ok"])
    expect(keys(outputFields(send!))).toEqual(["id"])
    expect(keys(inputFields(unknown!))).toEqual([])
  })

  it("is empty for other nodes and foreign nodes", () => {
    const model = buildModel(fixture("oas30.yaml"))
    expect(inputFields(model.root()!).size).toBe(0)
    const foreign = { ...model.root()! }
    expect(inputFields(foreign).size).toBe(0)
    expect(operationsOf(foreign)).toEqual([])
    expect(typeOf(foreign)).toBeUndefined()
  })
})

describe("operationsOf", () => {
  it("lists every operation of an API and the operations of a tag", () => {
    const model = buildModel(fixture("oas32.yaml"))
    expect(operationsOf(model.root()!).map((op) => op.get("name"))).toEqual(["queryPets", "copyPets", "listPets"])
    expect(operationsOf(at(model, "oas:Tag", "/tags/1")).map((op) => op.get("name"))).toEqual(["queryPets"])
    expect(operationsOf(at(model, "oas:Tag", "/tags/0")).map((op) => op.get("name"))).toEqual(["queryPets"])
    expect(operationsOf(model.nodes("oas:Operation")[0]!)).toEqual([])
    expect(operationsOf(buildModel(fixture("asyncapi3.yaml")).root()!)).toHaveLength(3)
  })
})

describe("typeOf", () => {
  it("returns the referenced definition of a field", () => {
    const model = buildModel(fixture("oas30.yaml"))
    expect(typeOf(at(model, "oas:Reference", "/components/schemas/Pet/properties/kind"))?.pointer()).toBe(
      "/components/schemas/Kind",
    )
    expect(typeOf(at(model, "oas:Schema", "/components/schemas/Pet/properties/name"))).toBeUndefined()
    expect(typeOf(at(model, "oas:Schema", "/components/schemas/PetList"))?.pointer()).toBe("/components/schemas/Pet")
    expect(typeOf(at(model, "oas:Schema", "/components/schemas/Pet/properties/list"))).toBeUndefined()
    const oas31 = buildModel(fixture("oas31.yaml"))
    expect(typeOf(at(oas31, "oas:Schema", "/components/schemas/Pet/properties/parent"))?.pointer()).toBe(
      "/components/schemas/Pet",
    )
  })
})
