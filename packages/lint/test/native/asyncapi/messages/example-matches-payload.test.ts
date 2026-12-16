import { describe, expect, it } from "vite-plus/test"
import {
  exampleMessage,
  messageExampleMatchesPayload,
} from "../../../../src/native/asyncapi/messages/example-matches-payload.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3, large3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(messageExampleMatchesPayload, text)).filter(
    (result) => result.code === "message-example-matches-payload",
  )

describe("message-example-matches-payload", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(messageExampleMatchesPayload)
  })

  it("checks payload and headers, naming the example by name or index", async () => {
    const text = doc2(
      "channels:\n  a:\n    publish:\n      message:\n        payload: { type: object, required: [id] }\n        headers: { type: object, properties: { h: { type: string } } }\n        examples:\n          - name: first\n            headers: { h: 1 }\n          - payload: {}\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "message-example-matches-payload",
        message: 'Example "first" does not match the message headers: "h" property type must be string',
        path: "channels.a.publish.message.examples.0.headers.h",
        severity: 0,
      },
      {
        code: "message-example-matches-payload",
        message: 'Example 1 does not match the message payload: "payload" property must have required property "id"',
        path: "channels.a.publish.message.examples.1.payload",
        severity: 0,
      },
    ])
  })

  it("checks a component message once, wherever it is used", async () => {
    const text = doc3(
      "channels:\n  a:\n    address: a\n    messages:\n      m: { $ref: '#/components/messages/M' }\n      n: { $ref: '#/components/messages/M' }\ncomponents:\n  messages:\n    M:\n      payload: { type: string }\n      examples: [ { payload: 5 } ]\n",
    )
    expect((await lint(text)).map((result) => result.path)).toEqual(["components.messages.M.examples.0.payload"])
  })

  it("skips payloads of other schema formats and schemas that do not compile", async () => {
    const avro = doc3(
      "channels:\n  a:\n    address: a\n    messages:\n      m:\n        payload: { schemaFormat: application/vnd.apache.avro;version=1.9.0, schema: { type: record, name: U, fields: [] } }\n        examples: [ { payload: 5 } ]\n      n:\n        payload: { type: strin }\n        examples: [ { payload: 5 } ]\n",
    )
    expect(await lint(avro)).toEqual([])
  })

  it("keeps the engine's message for a problem outside the examples", () => {
    const problem = { path: ["m", "payload"], message: "Payload is wrong", onKey: false, kind: "invalid" as const }
    expect(exampleMessage({}, ["m"], problem)).toBe("Payload is wrong")
    expect(exampleMessage({ examples: [] }, ["m"], { ...problem, path: ["m", "examples", "0"] })).toBe(
      "Payload is wrong",
    )
    expect(exampleMessage({}, ["m"], { ...problem, path: ["m", "examples", 0, "payload"] })).toBe("Payload is wrong")
  })

  it("names an example without a name by its index and keeps a detail without a leading clause", () => {
    const problem = {
      path: ["examples", 0, "payload"],
      message: "Payload is wrong",
      onKey: false,
      kind: "invalid" as const,
    }
    expect(exampleMessage({ examples: [5] }, [], problem)).toBe(
      "Example 0 does not match the message payload: Payload is wrong",
    )
  })

  it("accepts large documents", async () => {
    expect(await lint(large3())).toEqual([])
  })
})
