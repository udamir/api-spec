import { describe, expect, it } from "vite-plus/test"
import { at, fixture, line, listing } from "./load.ts"
import { oas3_0, oas3_1, oas3_2 } from "../../src/model/formats.ts"
import { buildModel } from "../../src/model/model.ts"

const pointers = (model: ReturnType<typeof buildModel>, kind: string): string[] =>
  model.nodes(kind).map((node) => node.pointer())

describe("OpenAPI 2.0 kind tree", () => {
  const model = buildModel(fixture("oas2.yaml"))

  it("gives kinds by position", () => {
    expect(model.family).toBe("openapi")
    expect(model.version).toBe("2.0")
    expect(pointers(model, "oas:Operation")).toEqual(["/paths/~1pets~1{id}/get"])
    expect(pointers(model, "oas:SecurityScheme")).toEqual(["/securityDefinitions/key", "/securityDefinitions/oauth"])
    expect(line(at(model, "oas:Items", "/paths/~1pets~1{id}/get/parameters/0/items", "request"))).toBe(
      "oas:Items request Enum /paths/~1pets~1{id}/get/parameters/0/items",
    )
    expect(model.nodes("oas:Items")).toHaveLength(2)
    expect(
      at(model, "oas:Header", "/paths/~1pets~1{id}/get/responses/200/headers/X-Rate", "response").canonical,
    ).toEqual(["Output", "Enum"])
    expect(model.nodes("oas:ExternalDocs")).toHaveLength(3)
  })

  it("skips extensions of paths and responses, and methods 2.0 does not have", () => {
    const all = listing(model).join("\n")
    expect(all).not.toContain("x-ext")
    expect(all).not.toContain("x-foo")
    expect(all).not.toContain("/trace")
  })

  it("mounts the schema tree at definitions, body parameters and responses", () => {
    expect(at(model, "oas:Schema", "/definitions/Pet").canonical).toEqual(["Type"])
    expect(at(model, "oas:Schema", "/definitions/Pet/properties/tuple/items/1")).toBeDefined()
    expect(at(model, "oas:Schema", "/definitions/Pet/properties/extra/additionalProperties")).toBeDefined()
    expect(at(model, "oas:XML", "/definitions/Pet/properties/extra/xml")).toBeDefined()
    expect(model.nodes("oas:Discriminator")).toEqual([])
    expect(at(model, "oas:Schema", "/definitions/Pet", "request").parent()?.kind).toBe("oas:Reference")
    expect(at(model, "oas:Schema", "/responses/Error/schema", "response")).toBeDefined()
  })
})

describe("OpenAPI 3.0 kind tree", () => {
  const model = buildModel(fixture("oas30.yaml"))

  it("gives kinds by position, trace included, query and webhooks not", () => {
    expect(model.version).toBe("3.0")
    expect(model.nodes("oas:Operation").map((op) => op.get("name"))).toEqual([
      "listPets",
      "createPet",
      "petCreated",
      "tracePets",
    ])
    expect(listing(model).join("\n")).not.toContain("notAWebhookIn30")
    expect(pointers(model, "oas:Server")).toEqual([
      "/servers/0",
      "/components/links/self/server",
      "/paths/~1pets/post/servers/0",
      "/components/links/self/server",
    ])
    expect(pointers(model, "oas:ServerVariable")).toEqual(["/servers/0/variables/host"])
    expect(pointers(model, "oas:OAuthFlow")).toEqual(["/components/securitySchemes/oauth/flows/implicit"])
    expect(pointers(model, "oas:Encoding")).toEqual([
      "/components/requestBodies/Pet/content/multipart~1form-data/encoding/file",
    ])
  })

  it("treats a $ref with siblings as a reference (3.0)", () => {
    const tag = at(model, "oas:Reference", "/components/schemas/Pet/properties/tag")
    expect(tag.canonical).toEqual(["Field"])
    expect(tag.get("description")).toBe("ignored sibling")
    expect(tag.get("type")).toBe("string")
  })

  it("mounts parameter content, encodings, links and callbacks", () => {
    expect(
      at(model, "oas:Schema", "/paths/~1pets/get/parameters/1/content/application~1json/schema", "request"),
    ).toBeDefined()
    expect(at(model, "oas:Link", "/components/links/self", "response").parent()?.kind).toBe("oas:Reference")
    expect(at(model, "oas:Callback", "/components/callbacks/created").parent("Operation")?.get("name")).toBe(
      "createPet",
    )
  })

  it("visits a shared component once per scope", () => {
    const scopes = model.nodes("oas:Schema").filter((node) => node.pointer() === "/components/schemas/Pet")
    expect(scopes.map((node) => node.scope)).toEqual(["response", "request", null])
    const names = model.nodes("Field").filter((node) => node.pointer() === "/components/schemas/Pet/properties/name")
    expect(names.map((node) => node.scope)).toEqual(["response", "request", null])
  })
})

describe("OpenAPI 3.1 kind tree", () => {
  const model = buildModel(fixture("oas31.yaml"))

  it("adds webhooks and components.pathItems", () => {
    expect(model.version).toBe("3.1")
    expect(pointers(model, "oas:Operation")).toEqual([
      "/components/pathItems/Pets/post",
      "/paths/~1pets~1{id}/get",
      "/components/pathItems/Pets/post",
      "/webhooks/inline/post",
    ])
    expect(listing(model).join("\n")).not.toContain("notAnOperationIn31")
  })

  it("follows a path item reference with the site's scope and keeps the site key as the path", () => {
    const [fromPaths, fromWebhook] = model.nodes("oas:Operation").filter((op) => op.get("name") === "addPet")
    expect(fromPaths?.get("path")).toBe("/pets")
    expect(fromWebhook?.get("path")).toBeUndefined()
    expect(at(model, "oas:Reference", "/paths/~1animals").pointer()).toBe("/paths/~1animals")
  })

  it("treats a schema $ref next to other keywords as an applicator (2020-12)", () => {
    const parent = at(model, "oas:Schema", "/components/schemas/Pet/properties/parent")
    expect(parent.canonical).toEqual(["Field"])
    expect(parent.get("description")).toBe("parent pet")
    expect(parent.get("type")).toBe("object")
    const media = at(
      model,
      "oas:Schema",
      "/paths/~1pets~1{id}/get/responses/200/content/application~1json/schema",
      "response",
    )
    expect(media.get("description")).toBe("The pet (a sibling keyword)")
    expect(
      model
        .references()
        .to(["components", "schemas", "Pet"])
        .map((ref) => ref.path.join("/")),
    ).toContain("paths//pets/{id}/get/responses/200/content/application/json/schema")
  })

  it("mounts the 2020-12 applicators", () => {
    for (const pointer of [
      "/components/schemas/Pet/$defs/Local",
      "/components/schemas/Pet/patternProperties/^x-",
      "/components/schemas/Pet/dependentSchemas/name",
      "/components/schemas/Pet/if",
      "/components/schemas/Pet/then",
      "/components/schemas/Pet/else",
      "/components/schemas/Pet/propertyNames",
      "/components/schemas/Pet/properties/tags/prefixItems/0",
      "/components/schemas/Pet/properties/tags/items",
      "/components/schemas/Pet/properties/tags/contains",
    ])
      expect(at(model, "oas:Schema", pointer).kind).toBe("oas:Schema")
    expect(pointers(model, "oas:ExampleValue")).toContain("/components/schemas/Pet/examples/0")
  })

  it("keeps unresolved, external and cyclic references as reference nodes without a target", () => {
    for (const name of ["dangling", "remote", "loop"]) {
      const node = at(model, "oas:Reference", `/components/schemas/Pet/properties/${name}`)
      expect(node.get("type")).toBeUndefined()
    }
    const remote = model.references().all.find((ref) => ref.ref === "other.yaml#/Pet")
    expect(remote?.target).toBeUndefined()
  })

  it("follows a reference to the document root as a schema", () => {
    const root = model.nodes("oas:Schema").find((node) => node.pointer() === "")
    expect(root?.parent()?.pointer()).toBe("/components/schemas/Self")
  })
})

describe("OpenAPI 3.2 kind tree", () => {
  const model = buildModel(fixture("oas32.yaml"))

  it("adds the query method, additionalOperations, streaming media types and components.mediaTypes", () => {
    expect(model.version).toBe("3.2")
    expect(model.nodes("oas:Operation").map((op) => `${String(op.get("method"))} ${String(op.get("path"))}`)).toEqual([
      "query /pets",
      "copy /pets",
      "get /pets",
    ])
    expect(
      at(model, "oas:Reference", "/paths/~1pets/query/responses/200/content/application~1jsonl/itemSchema", "response"),
    ).toBeDefined()
    expect(pointers(model, "oas:Encoding")).toEqual([
      "/paths/~1pets/query/responses/200/content/application~1jsonl/itemEncoding",
      "/paths/~1pets/query/responses/200/content/multipart~1mixed/prefixEncoding/0",
    ])
    expect(at(model, "oas:MediaType", "/components/mediaTypes/Events", "response").parent()?.kind).toBe("oas:Reference")
    expect(at(model, "oas:SecurityScheme", "/components/securitySchemes/old").get("deprecated")).toBe(true)
    expect(at(model, "oas:Server", "/servers/0").get("name")).toBe("prod")
  })

  it("builds each version's tree from the formats it is given", () => {
    const doc = fixture("oas32.yaml")
    expect(buildModel(doc, [oas3_0]).nodes("oas:Operation")).toHaveLength(1)
    expect(buildModel(doc, [oas3_1]).nodes("oas:Operation")).toHaveLength(1)
    expect(buildModel(doc, [oas3_2]).nodes("oas:Operation")).toHaveLength(3)
    expect(buildModel({ ...(doc as object), openapi: "3.9.0" }).nodes("oas:Operation")).toHaveLength(3)
  })
})
