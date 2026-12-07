import { describe, expect, it } from "vite-plus/test"
import { at, fixture, listing } from "./load.ts"
import { isJsonSchemaFormat } from "../../src/kinds/index.ts"
import { buildModel } from "../../src/model/model.ts"

const v2 = (version: string): ReturnType<typeof buildModel> =>
  buildModel({ ...(fixture("asyncapi2.yaml") as object), asyncapi: version })

const pointers = (model: ReturnType<typeof buildModel>, kind: string): string[] =>
  model.nodes(kind).map((node) => node.pointer())

describe("AsyncAPI 2.x kind tree", () => {
  const model = v2("2.6.0")

  it("gives kinds by position", () => {
    expect(model.family).toBe("asyncapi")
    expect(model.version).toBe("2.6")
    expect(pointers(model, "asyncapi:Channel")).toEqual([
      "/channels/user~1signedup",
      "/channels/avro~1topic",
      "/components/channels/other",
    ])
    expect(model.nodes("asyncapi:Operation").map((op) => op.get("name"))).toEqual([
      "onUserSignedUp",
      "sendUserEvent",
      "sendAvro",
    ])
    expect(pointers(model, "asyncapi:MessageExample")).toEqual([
      "/components/messages/UserSignedUp/examples/0",
      "/components/messages/UserSignedUp/examples/0",
      "/components/messages/UserSignedUp/examples/0",
    ])
    expect(pointers(model, "asyncapi:CorrelationId")).toContain("/components/correlationIds/trace")
    expect(at(model, "asyncapi:Parameter", "/channels/user~1signedup/parameters/userId").get("name")).toBe("userId")
  })

  it("mounts message `oneOf` alternatives as messages", () => {
    const deleted = at(model, "asyncapi:Message", "/channels/user~1signedup/subscribe/message/oneOf/1", "response")
    expect(deleted.get("name")).toBe("UserDeleted")
    expect(deleted.parent()?.kind).toBe("asyncapi:Operation")
  })

  it("mounts JSON Schema payloads, not payloads of other schema formats", () => {
    expect(at(model, "asyncapi:Message", "/channels/avro~1topic/subscribe/message", "response")).toBeDefined()
    expect(listing(model).join("\n")).not.toContain("/channels/avro~1topic/subscribe/message/payload")
    expect(isJsonSchemaFormat(undefined)).toBe(true)
    expect(isJsonSchemaFormat("application/vnd.aai.asyncapi+json;version=2.6.0")).toBe(true)
    expect(isJsonSchemaFormat("application/schema+yaml;version=draft-07")).toBe(true)
    expect(isJsonSchemaFormat("application/vnd.oai.openapi;version=3.0.0")).toBe(true)
    expect(isJsonSchemaFormat("application/raml+yaml;version=1.0")).toBe(false)
    expect(isJsonSchemaFormat(42)).toBe(false)
  })

  it("mounts the draft-07 schema tree and binding schemas", () => {
    expect(at(model, "asyncapi:Schema", "/components/schemas/User/definitions/Local")).toBeDefined()
    expect(at(model, "asyncapi:Schema", "/components/schemas/User/dependencies/id")).toBeDefined()
    expect(at(model, "asyncapi:Reference", "/components/schemas/User/properties/friends/items/0")).toBeDefined()
    expect(at(model, "asyncapi:Schema", "/channels/user~1signedup/bindings/ws/query")).toBeDefined()
    expect(at(model, "asyncapi:Schema", "/components/messageBindings/b1/kafka/key")).toBeDefined()
    expect(pointers(model, "asyncapi:ExampleValue")).toContain("/components/schemas/User/properties/id/examples/0")
  })

  it.each([
    ["2.0.0", [0, 0, 0, 0]],
    ["2.1.0", [0, 0, 0, 0]],
    ["2.2.0", [0, 0, 0, 0]],
    ["2.3.0", [1, 0, 0, 0]],
    ["2.4.0", [1, 1, 1, 0]],
    ["2.5.0", [1, 1, 1, 1]],
    ["2.6.0", [1, 1, 1, 1]],
    ["2.9.0", [1, 1, 1, 1]],
  ])("%s: components.servers/channels, serverVariables, operation security, server tags: %j", (version, expected) => {
    const [servers, variables, security, tags] = expected
    const minor = v2(version)
    expect(minor.nodes("asyncapi:Server").filter((n) => n.pointer() === "/components/servers/dev")).toHaveLength(
      servers!,
    )
    expect(minor.nodes("asyncapi:Channel").filter((n) => n.pointer() === "/components/channels/other")).toHaveLength(
      servers!,
    )
    const variable = minor
      .nodes("asyncapi:ServerVariable")
      .filter((n) => n.pointer() === "/components/serverVariables/port")
    expect(variable).toHaveLength(variables!)
    expect(
      pointers(minor, "asyncapi:SecurityRequirement").includes("/channels/user~1signedup/publish/security/0"),
    ).toBe(security === 1)
    expect(pointers(minor, "asyncapi:Tag").includes("/servers/prod/tags/0")).toBe(tags === 1)
  })
})

describe("AsyncAPI 3.x kind tree", () => {
  const model = buildModel(fixture("asyncapi3.yaml"))

  it("gives kinds by position, operations at the top level", () => {
    expect(model.version).toBe("3.0")
    expect(model.nodes("asyncapi:Operation").map((op) => op.get("name"))).toEqual([
      "receiveUserSignedUp",
      "sendUserSignedUp",
      "unknownAction",
    ])
    expect(pointers(model, "asyncapi:Reply")).toEqual([
      "/operations/receiveUserSignedUp/reply",
      "/components/replies/ackReply",
      "/components/replies/ackReply",
    ])
    expect(at(model, "asyncapi:Parameter", "/channels/userSignedUp/parameters/userId").canonical).toEqual(["Enum"])
    expect(pointers(model, "asyncapi:Tag")).toEqual(["/info/tags/0", "/components/tags/t"])
    expect(at(model, "asyncapi:SecurityScheme", "/components/securitySchemes/creds").parent()?.kind).toBe(
      "asyncapi:Reference",
    )
  })

  it("does not follow links to channels and servers", () => {
    const all = listing(model).join("\n")
    expect(all).not.toContain("/operations/receiveUserSignedUp/channel")
    expect(all).not.toContain("/channels/userSignedUp/servers")
    expect(model.references().isReferenced(["channels", "userSignedUp"])).toBe(true)
    expect(model.references().isReferenced(["servers", "prod"])).toBe(true)
    expect(
      model
        .references()
        .to(["channels", "userSignedUp"])
        .map((ref) => ref.path.at(-1)),
    ).toEqual(["channel", "channel", "channel"])
  })

  it("mounts multi-format schemas of JSON Schema formats only", () => {
    expect(at(model, "asyncapi:Schema", "/components/schemas/JsonUser/schema").canonical).toEqual(["Type"])
    expect(at(model, "asyncapi:Schema", "/components/messages/UserSignedUp/headers/schema")).toBeDefined()
    const all = listing(model).join("\n")
    expect(all).not.toContain("/components/schemas/AvroUser")
    expect(all).not.toContain("/channels/avro/messages/AvroMsg/payload")
  })

  it("uses the 3.x tree for 3.1 and later 3.x minors", () => {
    const doc = fixture("asyncapi3.yaml") as object
    expect(buildModel({ ...doc, asyncapi: "3.1.0" }).nodes("asyncapi:Operation")).toHaveLength(3)
    expect(buildModel({ ...doc, asyncapi: "3.7.0" }).version).toBe("3")
    expect(buildModel({ ...doc, asyncapi: "3.7.0" }).nodes("asyncapi:Operation")).toHaveLength(3)
  })
})
