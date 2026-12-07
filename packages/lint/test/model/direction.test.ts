// One test per row of the direction table in README.md (R-18, Q14).

import { describe, expect, it } from "vite-plus/test"
import { at, fixture, protoFixture } from "./load.ts"
import { buildModel, type Model } from "../../src/model/model.ts"

type Row = readonly [
  construct: string,
  kind: string,
  pointer: string,
  scope: string | null,
  direction: string,
  label: string,
]

const check = (model: Model, [, kind, pointer, scope, direction, label]: Row): void => {
  const node = at(model, kind, pointer, scope)
  expect(node.get("direction")).toBe(direction)
  if (label === "-") expect(node.canonical.filter((l) => l === "Input" || l === "Output")).toEqual([])
  else expect(node.canonical).toContain(label)
}

describe("OpenAPI direction table", () => {
  const oas2 = buildModel(fixture("oas2.yaml"))
  const oas30 = buildModel(fixture("oas30.yaml"))
  const oas31 = buildModel(fixture("oas31.yaml"))

  it.each<Row>([
    ["2.0 operation parameter", "oas:Parameter", "/paths/~1pets~1{id}/get/parameters/0", "request", "request", "Input"],
    ["2.0 body parameter", "oas:Parameter", "/paths/~1pets~1{id}/get/parameters/1", "request", "request", "Input"],
    ["2.0 response", "oas:Response", "/paths/~1pets~1{id}/get/responses/200", "response", "response", "Output"],
    [
      "2.0 response header",
      "oas:Header",
      "/paths/~1pets~1{id}/get/responses/200/headers/X-Rate",
      "response",
      "response",
      "Output",
    ],
  ])("%s", (...row) => check(oas2, row))

  it.each<Row>([
    ["path item parameter", "oas:Parameter", "/paths/~1pets/parameters/0", "request", "request", "Input"],
    ["component parameter", "oas:Parameter", "/components/parameters/limit", "request", "request", "Input"],
    ["request body", "oas:RequestBody", "/components/requestBodies/Pet", "request", "request", "Input"],
    ["request body schema", "oas:Schema", "/components/schemas/Pet", "request", "request", "Type"],
    ["response", "oas:Response", "/paths/~1pets/get/responses/200", "response", "response", "Output"],
    [
      "response header (reference)",
      "oas:Reference",
      "/paths/~1pets/get/responses/200/headers/X-Next",
      "response",
      "response",
      "Output",
    ],
    ["response schema", "oas:Schema", "/components/schemas/PetList", "response", "response", "Type"],
    ["component response", "oas:Response", "/components/responses/Error", "response", "response", "Output"],
    [
      "callback request body",
      "oas:RequestBody",
      "/components/callbacks/created/{$request.body#~1callbackUrl}/post/requestBody",
      "response",
      "response",
      "Input",
    ],
    [
      "callback response",
      "oas:Response",
      "/components/callbacks/created/{$request.body#~1callbackUrl}/post/responses/200",
      "request",
      "request",
      "Output",
    ],
    [
      "callback response header",
      "oas:Header",
      "/components/callbacks/created/{$request.body#~1callbackUrl}/post/responses/200/headers/X-Ack",
      "request",
      "request",
      "Output",
    ],
    ["component header (no position)", "oas:Header", "/components/headers/next", null, "-", "-"],
  ])("3.x %s", (...row) => {
    if (row[5] === "-") {
      const node = at(oas30, row[1], row[2], row[3])
      expect(node.get("direction")).toBeUndefined()
      expect(node.canonical).toEqual([])
    } else check(oas30, row)
  })

  it.each<Row>([
    ["webhook request body", "oas:RequestBody", "/webhooks/inline/post/requestBody", "response", "response", "Input"],
    ["webhook response", "oas:Response", "/webhooks/inline/post/responses/200", "request", "request", "Output"],
    [
      "webhook via path item reference",
      "oas:RequestBody",
      "/components/pathItems/Pets/post/requestBody",
      "response",
      "response",
      "Input",
    ],
    [
      "path via path item reference",
      "oas:RequestBody",
      "/components/pathItems/Pets/post/requestBody",
      "request",
      "request",
      "Input",
    ],
  ])("3.1 %s", (...row) => check(oas31, row))
})

describe("AsyncAPI direction table", () => {
  const aas2 = buildModel(fixture("asyncapi2.yaml"))
  const aas3 = buildModel(fixture("asyncapi3.yaml"))

  it.each<Row>([
    ["publish operation", "asyncapi:Operation", "/channels/user~1signedup/publish", "request", "receive", "-"],
    ["publish message", "asyncapi:Message", "/components/messages/UserSignedUp", "request", "receive", "Input"],
    ["publish payload", "asyncapi:Schema", "/components/schemas/User", "request", "receive", "Type"],
    ["subscribe operation", "asyncapi:Operation", "/channels/user~1signedup/subscribe", "response", "send", "-"],
    ["subscribe message", "asyncapi:Message", "/components/messages/UserSignedUp", "response", "send", "Output"],
    [
      "subscribe oneOf message",
      "asyncapi:Message",
      "/channels/user~1signedup/subscribe/message/oneOf/1",
      "response",
      "send",
      "Output",
    ],
  ])("2.x %s", (...row) => check(aas2, row))

  it("2.x component messages have no direction", () => {
    const message = at(aas2, "asyncapi:Message", "/components/messages/UserSignedUp", null)
    expect(message.get("direction")).toBeUndefined()
    expect(message.canonical).toEqual([])
  })

  it.each<Row>([
    ["receive operation", "asyncapi:Operation", "/operations/receiveUserSignedUp", "request", "receive", "-"],
    ["receive messages", "asyncapi:Message", "/components/messages/UserSignedUp", "request", "receive", "Input"],
    ["reply of receive", "asyncapi:Reply", "/operations/receiveUserSignedUp/reply", "response", "send", "-"],
    [
      "reply messages of receive",
      "asyncapi:Message",
      "/channels/userSignedUp/messages/Ack",
      "response",
      "send",
      "Output",
    ],
    ["send operation", "asyncapi:Operation", "/operations/sendUserSignedUp", "response", "send", "-"],
    ["send messages", "asyncapi:Message", "/components/messages/UserSignedUp", "response", "send", "Output"],
    ["reply of send (reference)", "asyncapi:Reply", "/components/replies/ackReply", "request", "receive", "-"],
    [
      "reply messages of send",
      "asyncapi:Message",
      "/channels/userSignedUp/messages/Ack",
      "request",
      "receive",
      "Input",
    ],
  ])("3.x %s", (...row) => check(aas3, row))

  it("3.x channel messages and operations without a known action have no direction", () => {
    expect(at(aas3, "asyncapi:Message", "/channels/userSignedUp/messages/Ack", null).get("direction")).toBeUndefined()
    expect(at(aas3, "asyncapi:Operation", "/operations/unknownAction", null).get("direction")).toBeUndefined()
  })
})

describe("ProtoAPI direction table", () => {
  const proto = buildModel(protoFixture())
  const method = "/services/shop.v1.PetService/methods/GetPet"

  it.each<Row>([
    ["method request", "proto:Request", `${method}/request`, "request", "request", "Input"],
    ["method response", "proto:Response", `${method}/response`, "response", "response", "Output"],
  ])("%s", (...row) => check(proto, row))

  it("messages are positional and have no direction", () => {
    const pet = at(proto, "proto:Message", "/components/messages/shop.v1.Pet")
    expect(pet.get("direction")).toBeUndefined()
    expect(at(proto, "proto:Method", method).get("direction")).toBeUndefined()
  })
})
