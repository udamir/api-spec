import { describe, expect, it } from "vite-plus/test"
import { at, fixture, protoFixture } from "./load.ts"
import { buildModel } from "../../src/model/model.ts"
import { protoFieldType, schemaType } from "../../src/kinds/index.ts"

const oas2 = buildModel(fixture("oas2.yaml"))
const oas30 = buildModel(fixture("oas30.yaml"))
const oas31 = buildModel(fixture("oas31.yaml"))
const aas2 = buildModel(fixture("asyncapi2.yaml"))
const aas3 = buildModel(fixture("asyncapi3.yaml"))
const proto = buildModel(protoFixture())

describe("canonical properties mean the same in every format (R-19)", () => {
  it("name: operation id, rpc name, AsyncAPI 3 operation key", () => {
    expect(oas30.nodes("Operation")[0]?.get("name")).toBe("listPets")
    expect(aas2.nodes("Operation")[0]?.get("name")).toBe("onUserSignedUp")
    expect(aas3.nodes("Operation")[0]?.get("name")).toBe("receiveUserSignedUp")
    expect(proto.nodes("Operation")[0]?.get("name")).toBe("GetPet")
  })

  it("name: a type is named by its component key or short name, a field by its property name", () => {
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet").get("name")).toBe("Pet")
    expect(at(oas2, "oas:Schema", "/definitions/Pet").get("name")).toBe("Pet")
    expect(at(aas2, "asyncapi:Schema", "/components/schemas/User").get("name")).toBe("User")
    expect(at(proto, "proto:Message", "/components/messages/shop.v1.Pet").get("name")).toBe("Pet")
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet/properties/name").get("name")).toBe("name")
    expect(at(oas30, "oas:Reference", "/components/schemas/Pet/properties/kind").get("name")).toBe("kind")
    expect(at(aas2, "asyncapi:Schema", "/components/schemas/User/properties/email").get("name")).toBe("email")
  })

  it("type: normalized across JSON Schema and protobuf scalars", () => {
    expect(at(oas2, "oas:Schema", "/definitions/Pet/properties/id").get("type")).toBe("integer")
    expect(at(proto, "proto:Field", "/components/messages/shop.v1.Pet/properties/id").get("type")).toBe("integer")
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet/properties/photo").get("type")).toBe("bytes")
    expect(at(oas2, "oas:Schema", "/definitions/Pet/properties/photo").get("type")).toBe("bytes")
    expect(at(proto, "proto:Field", "/components/messages/shop.v1.Pet/properties/photo").get("type")).toBe("bytes")
    expect(at(oas30, "oas:Schema", "/components/schemas/Kind").get("type")).toBe("enum")
    expect(at(oas30, "oas:Reference", "/components/schemas/Pet/properties/kind").get("type")).toBe("enum")
    expect(at(proto, "proto:Field", "/components/messages/shop.v1.Pet/properties/kind").get("type")).toBe("enum")
  })

  it("required: in the parent's list, on a parameter, or proto presence and field behavior", () => {
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet/properties/name").get("required")).toBe(true)
    expect(at(oas30, "oas:Reference", "/components/schemas/Pet/properties/kind").get("required")).toBe(false)
    expect(at(oas30, "oas:Parameter", "/components/parameters/limit", "request").get("required")).toBe(true)
    expect(at(oas30, "oas:Reference", "/paths/~1pets/get/parameters/0", "request").get("required")).toBe(true)
    expect(at(oas30, "oas:RequestBody", "/components/requestBodies/Pet", "request").get("required")).toBe(true)
    expect(at(oas30, "oas:Header", "/components/headers/next").get("required")).toBe(true)
    expect(at(aas2, "asyncapi:Schema", "/components/schemas/User/properties/id").get("required")).toBe(true)
    expect(
      proto
        .nodes("Field")
        .map((f) => f.get("required"))
        .filter(Boolean),
    ).toHaveLength(1)
    expect(oas30.nodes("Operation")[0]?.get("required")).toBeUndefined()
  })

  it("deprecated: a boolean where the format has the keyword, undefined elsewhere", () => {
    expect(oas2.nodes("Operation")[0]?.get("deprecated")).toBe(true)
    expect(oas30.nodes("Operation")[0]?.get("deprecated")).toBe(false)
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet/properties/photo").get("deprecated")).toBe(true)
    expect(at(oas2, "oas:Schema", "/definitions/Pet").get("deprecated")).toBeUndefined()
    expect(at(oas30, "oas:Reference", "/paths/~1pets/get/parameters/0", "request").get("deprecated")).toBe(true)
    expect(at(aas2, "asyncapi:Channel", "/channels/user~1signedup").get("deprecated")).toBe(true)
    expect(at(aas2, "asyncapi:Schema", "/components/schemas/User").get("deprecated")).toBe(true)
    expect(at(aas2, "asyncapi:Message", "/components/messages/UserSignedUp").get("deprecated")).toBeUndefined()
    expect(at(oas30, "oas:Info", "/info").get("deprecated")).toBeUndefined()
  })

  it("version: info.version, or null when the document has none", () => {
    expect(oas30.root()?.get("version")).toBe("1.0.0")
    expect(aas3.root()?.get("version")).toBe("3.0.0")
    expect(buildModel({ openapi: "3.0.0" }).root()?.get("version")).toBeNull()
    expect(oas30.nodes("Operation")[0]?.get("version")).toBeUndefined()
  })

  it("description: no summary fallback unless asked", () => {
    const op = oas30.nodes("Operation")[0]
    expect(op?.get("description")).toBeUndefined()
    expect(
      buildModel(fixture("oas30.yaml"), undefined, { summaryFallback: true }).nodes("Operation")[0]?.get("description"),
    ).toBe("List pets")
    expect(oas2.root()?.get("description")).toBe("Pet store")
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet/properties/name").get("description")).toBe("The name.")
    expect(buildModel(fixture("oas31.yaml"), undefined, { summaryFallback: true }).root()?.get("description")).toBe(
      "Pets API",
    )
  })

  it("a property a format or kind does not have is undefined", () => {
    const info = at(oas30, "oas:Info", "/info")
    for (const property of ["name", "type", "rawType", "path", "method", "direction", "streaming", "unknown"])
      expect(info.get(property)).toBeUndefined()
  })
})

describe("OpenAPI and AsyncAPI properties", () => {
  it("names parameters, headers, responses, messages and enum values", () => {
    expect(at(oas30, "oas:Parameter", "/paths/~1pets/parameters/0", "request").get("name")).toBe("limit")
    expect(at(oas30, "oas:Header", "/components/headers/next").get("name")).toBe("next")
    expect(at(oas30, "oas:Reference", "/paths/~1pets/get/responses/4XX", "response").get("name")).toBe("4XX")
    expect(at(aas2, "asyncapi:Message", "/components/messages/UserSignedUp").get("name")).toBe("userSignedUp")
    expect(at(aas3, "asyncapi:Message", "/components/messages/UserSignedUp").get("name")).toBe("UserSignedUp")
    expect(at(aas3, "asyncapi:Message", "/channels/userSignedUp/messages/Ack").get("name")).toBe("Ack")
    expect(at(oas30, "oas:EnumValue", "/components/schemas/Kind/enum/0").get("name")).toBe("dog")
    expect(at(oas31, "oas:EnumValue", "/components/schemas/Kind/enum/2").get("name")).toBeUndefined()
    expect(at(oas30, "oas:Server", "/servers/0").get("name")).toBeUndefined()
    expect(oas30.root()?.get("name")).toBe("Pets")
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet/properties/list/items").get("name")).toBeUndefined()
  })

  it("types enum values by their JSON value", () => {
    const types = oas31
      .nodes("oas:EnumValue")
      .filter((n) => n.scope === null)
      .map((n) => n.get("type"))
    expect(types).toEqual(["string", "string", "integer", "boolean", undefined])
    expect(at(oas31, "oas:EnumValue", "/components/schemas/Kind/enum/0").get("rawType")).toBe("string")
    expect(at(aas3, "asyncapi:EnumValue", "/channels/userSignedUp/parameters/userId/enum/0").get("type")).toBe("string")
  })

  it("types parameters by their schema (3.x) or themselves (2.0)", () => {
    expect(at(oas30, "oas:Parameter", "/components/parameters/limit", "request").get("type")).toBe("string")
    expect(at(oas30, "oas:Parameter", "/components/parameters/limit", "request").get("rawType")).toBe("string")
    expect(at(oas30, "oas:Parameter", "/paths/~1pets/parameters/0", "request").get("type")).toBe("integer")
    expect(at(oas30, "oas:Parameter", "/paths/~1pets/get/parameters/1", "request").get("type")).toBeUndefined()
    expect(at(oas2, "oas:Parameter", "/parameters/id", "request").get("type")).toBe("bytes")
    expect(at(oas2, "oas:Parameter", "/paths/~1pets~1{id}/get/parameters/0", "request").get("type")).toBe("array")
    expect(at(oas2, "oas:Parameter", "/paths/~1pets~1{id}/get/parameters/1", "request").get("type")).toBe("object")
    expect(at(oas2, "oas:Header", "/paths/~1pets~1{id}/get/responses/200/headers/X-Rate", "response").get("type")).toBe(
      "enum",
    )
    expect(at(oas30, "oas:Schema", "/components/schemas/Pet").get("rawType")).toBe("object")
    expect(at(oas30, "oas:Reference", "/components/schemas/Pet/properties/kind").get("rawType")).toBe(
      "#/components/schemas/Kind",
    )
  })

  it("normalizes JSON Schema types", () => {
    expect(schemaType({ type: ["integer", "null"] })).toBe("integer")
    expect(schemaType({ type: ["string", "integer"] })).toBeUndefined()
    expect(schemaType({ type: "null" })).toBeUndefined()
    expect(schemaType({ type: 1 })).toBeUndefined()
    expect(schemaType({ type: "string", format: "byte" })).toBe("bytes")
    expect(schemaType({ properties: {} })).toBe("object")
    expect(schemaType({ items: {} })).toBe("array")
    expect(schemaType({ prefixItems: [] })).toBe("array")
    expect(schemaType({})).toBeUndefined()
    expect(schemaType({ $ref: "#/x" })).toBeUndefined()
    expect(schemaType("string")).toBeUndefined()
    expect(protoFieldType({ type: "sfixed64" })).toBe("integer")
    expect(protoFieldType({ type: "double" })).toBe("number")
    expect(protoFieldType({ type: "bool" })).toBe("boolean")
    expect(protoFieldType({ type: "group" })).toBeUndefined()
    expect(protoFieldType({})).toBeUndefined()
  })

  it("reads the path and method of operations", () => {
    const ops = oas30.nodes("oas:Operation")
    expect(ops.map((op) => [op.get("path"), op.get("method")])).toEqual([
      ["/pets", "get"],
      ["/pets", "post"],
      ["{$request.body#/callbackUrl}", "post"],
      ["/pets", "trace"],
    ])
    expect(at(oas30, "oas:PathItem", "/paths/~1pets").get("path")).toBe("/pets")
    expect(at(oas31, "oas:PathItem", "/components/pathItems/Pets").get("path")).toBe("/pets")
    expect(at(oas31, "oas:Operation", "/webhooks/inline/post").get("path")).toBeUndefined()
    expect(at(oas31, "oas:PathItem", "/webhooks/inline").get("path")).toBeUndefined()
  })

  it("treats tags as services only when asked (Q13)", () => {
    expect(oas30.nodes("Service")).toEqual([])
    expect(aas2.nodes("Service")).toEqual([])
    const tagged = buildModel(fixture("oas30.yaml"), undefined, { tagServices: true })
    expect(tagged.nodes("Service").map((tag) => tag.get("name"))).toEqual(["pets"])
  })
})
