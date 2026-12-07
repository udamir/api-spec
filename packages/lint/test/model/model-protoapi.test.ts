import { describe, expect, it } from "vite-plus/test"
import { at, protoFixture } from "./load.ts"
import { inputFields, operationsOf, outputFields, typeOf } from "../../src/model/helpers.ts"
import { buildModel } from "../../src/model/model.ts"
import { packageVersion } from "../../src/kinds/index.ts"

const model = buildModel(protoFixture())
const pet = "/components/messages/shop.v1.Pet"
const service = "/services/shop.v1.PetService"
const method = (name: string) => at(model, "proto:Method", `${service}/methods/${name}`)
const field = (pointer: string) => at(model, "proto:Field", pointer)

describe("ProtoAPI kind tree", () => {
  it("gives every element its kind and canonical kinds", () => {
    expect(model.family).toBe("protoapi")
    expect(model.version).toBe("0")
    const counts = Object.fromEntries(
      [
        "Document",
        "File",
        "Service",
        "Method",
        "Request",
        "Response",
        "Message",
        "Field",
        "Oneof",
        "Enum",
        "EnumValue",
        "Extension",
      ].map((kind) => [kind, model.nodes(`proto:${kind}`).length]),
    )
    expect(counts).toEqual({
      Document: 1,
      File: 1,
      Service: 1,
      Method: 5,
      Request: 5,
      Response: 5,
      Message: 7,
      Field: 16,
      Oneof: 1,
      Enum: 1,
      EnumValue: 3,
      Extension: 1,
    })
    expect(model.root()?.canonical).toEqual(["Api"])
    expect(at(model, "proto:Enum", "/components/enums/shop.v1.Kind").canonical).toEqual(["Type", "Enum"])
    expect(at(model, "proto:Extension", "/components/extensions/shop.v1.audit").canonical).toEqual(["Field"])
    expect(model.nodes("Field")).toHaveLength(17)
    expect(model.nodes("Service").map((node) => node.get("name"))).toEqual(["PetService"])
  })

  it("collects references instead of following them", () => {
    const refs = model.references()
    expect(model.nodes("proto:Reference")).toEqual([])
    expect(refs.isReferenced(["components", "messages", "shop.v1.Pet.Toy"])).toBe(true)
    expect(refs.isReferenced(["components", "messages", "shop.v1.Orphan"])).toBe(false)
    expect(refs.isReferenced(["components", "enums", "shop.v1.Kind"])).toBe(true)
    expect(refs.to(["components", "messages", "shop.v1.Pet.Toy"]).map((ref) => ref.path.slice(-3).join("/"))).toEqual([
      "properties/toys/additionalProperties",
      "shop.v1.Orphan/properties/toys/items".split("/").slice(-3).join("/"),
    ])
    expect(refs.to(["components", "messages", "shop.v1.GetPetRequest"])).toHaveLength(3)
    expect(refs.all.every((ref) => ref.target !== undefined)).toBe(true)
  })
})

describe("ProtoAPI canonical properties", () => {
  it("names elements by short name, not by the fully qualified key", () => {
    expect(at(model, "proto:Message", pet).get("name")).toBe("Pet")
    expect(at(model, "proto:Message", `${pet}.Toy`).get("name")).toBe("Toy")
    expect(method("GetPet").get("name")).toBe("GetPet")
    expect(field(`${pet}/properties/nickname`).get("name")).toBe("nickname")
    expect(at(model, "proto:EnumValue", "/components/enums/shop.v1.Kind/values/KIND_DOG").get("name")).toBe("KIND_DOG")
    expect(at(model, "proto:File", "/files/shop~1v1~1shop.proto").get("name")).toBe("shop/v1/shop.proto")
    expect(model.root()?.get("name")).toBeUndefined()
  })

  it.each([
    ["id", "integer", "int64", true],
    ["nickname", "string", "string", false],
    ["tags", "array", "array", false],
    ["toys", "object", "object", false],
    ["kind", "enum", "#/components/enums/shop.v1.Kind", false],
    ["photo", "bytes", "bytes", false],
    ["shop", "message", "#/components/messages/shop.v1.Shop", false],
  ])("field %s has type %s (raw %s), required %s", (name, type, raw, required) => {
    const node = field(`${pet}/properties/${name}`)
    expect(node.get("type")).toBe(type)
    expect(node.get("rawType")).toBe(raw)
    expect(node.get("required")).toBe(required)
  })

  it("reads descriptions, deprecation and versions", () => {
    expect(at(model, "proto:Message", pet).get("description")).toBe("A pet.")
    expect(field(`${pet}/properties/photo`).get("deprecated")).toBe(true)
    expect(field(`${pet}/properties/id`).get("deprecated")).toBe(false)
    expect(method("WatchPets").get("deprecated")).toBe(true)
    expect(at(model, "proto:EnumValue", "/components/enums/shop.v1.Kind/values/KIND_CAT").get("deprecated")).toBe(true)
    expect(model.root()?.get("deprecated")).toBeUndefined()
    expect(model.root()?.get("version")).toBe("v1")
    expect(at(model, "proto:File", "/files/shop~1v1~1shop.proto").get("version")).toBe("v1")
    expect(at(model, "proto:Message", pet).get("version")).toBeUndefined()
    expect(at(model, "proto:Message", pet).get("type")).toBe("message")
    expect(at(model, "proto:Enum", "/components/enums/shop.v1.Kind").get("type")).toBe("enum")
  })

  it.each([
    ["GetPet", "none", false, false],
    ["WatchPets", "bidi", true, true],
    ["Upload", "client", true, false],
    ["Feed", "server", false, true],
  ])("rpc %s streams %s", (name, streaming, request, response) => {
    expect(method(name).get("streaming")).toBe(streaming)
    expect(at(model, "proto:Request", `${service}/methods/${name}/request`, "request").get("streaming")).toBe(request)
    expect(at(model, "proto:Response", `${service}/methods/${name}/response`, "response").get("streaming")).toBe(
      response,
    )
    expect(at(model, "proto:Request", `${service}/methods/${name}/request`, "request").get("type")).toBe("message")
  })

  it("reads HTTP bindings as path and method", () => {
    expect(method("GetPet").get("path")).toBe("/v1/pets/{id}")
    expect(method("GetPet").get("method")).toBe("get")
    expect(method("ListPets").get("path")).toBeUndefined()
    expect(method("ListPets").get("method")).toBeUndefined()
    expect(at(model, "proto:Request", `${service}/methods/GetPet/request`, "request").get("rawType")).toBe(
      "#/components/messages/shop.v1.GetPetRequest",
    )
  })

  it("recognizes package version suffixes", () => {
    expect(packageVersion("acme.pets.v1beta2")).toBe("v1beta2")
    expect(packageVersion("acme.v2p1alpha")).toBe("v2p1alpha")
    expect(packageVersion("acme.v1test")).toBe("v1test")
    expect(packageVersion("acme.pets")).toBeNull()
    expect(packageVersion(undefined)).toBeNull()
  })

  it("finds the version of the first entry file with one", () => {
    const docs = [
      {
        protoapi: "0.1",
        files: {
          "a.proto": { bundled: true, package: "google.v1" },
          "b.proto": { package: "x" },
          "c.proto": { package: "acme.v2" },
        },
      },
      { protoapi: "0.1", files: { "a.proto": { package: "acme" } } },
      { protoapi: "0.1" },
    ]
    expect(docs.map((doc) => buildModel(doc).root()?.get("version"))).toEqual(["v2", null, null])
  })
})

describe("ProtoAPI helpers", () => {
  it("returns request and response message fields", () => {
    expect([...inputFields(method("ListPets")).keys()]).toEqual(["page_size", "page_token"])
    expect([...outputFields(method("ListPets")).keys()]).toEqual(["pets", "next_page_token"])
    expect(inputFields(method("GetPet")).get("id")?.pointer()).toBe(
      "/components/messages/shop.v1.GetPetRequest/properties/id",
    )
  })

  it("returns a service's methods and an API's operations", () => {
    expect(operationsOf(at(model, "proto:Service", service)).map((op) => op.get("name"))).toEqual([
      "GetPet",
      "ListPets",
      "WatchPets",
      "Upload",
      "Feed",
    ])
    expect(operationsOf(model.root()!)).toHaveLength(5)
    expect(operationsOf(at(model, "proto:Message", pet))).toEqual([])
  })

  it("finds the definition of a field's type", () => {
    expect(typeOf(field(`${pet}/properties/shop`))?.pointer()).toBe("/components/messages/shop.v1.Shop")
    expect(typeOf(field(`${pet}/properties/kind`))?.pointer()).toBe("/components/enums/shop.v1.Kind")
    expect(typeOf(field(`${pet}/properties/toys`))?.pointer()).toBe(`${pet}.Toy`)
    expect(typeOf(field("/components/messages/shop.v1.Orphan/properties/toys"))?.pointer()).toBe(`${pet}.Toy`)
    expect(typeOf(field(`${pet}/properties/id`))).toBeUndefined()
  })
})
