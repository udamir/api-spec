import { describe, expect, it } from "vite-plus/test"
import { operationDescription } from "../../../../src/native/asyncapi/operations/description.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(operationDescription, text)).filter((result) => result.code === "operation-description")

describe("operation-description (AsyncAPI)", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(operationDescription)
  })

  it("reads 2.x operations by operationId or action and channel; traits may give the description", async () => {
    const text = doc2(
      "channels:\n  a:\n    publish: { operationId: pub }\n    subscribe:\n      description: '  '\n  b:\n    publish:\n      traits: [ { $ref: '#/components/operationTraits/t' } ]\n    subscribe:\n      traits: [ { summary: s }, { $ref: '#/missing' } ]\n  c: { $ref: '#/components/channels/c' }\ncomponents:\n  operationTraits:\n    t: { description: From a trait }\n  channels:\n    c:\n      publish: { description: d }\n      subscribe: 1\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "operation-description",
        message: 'Operation "pub" has no "description"',
        path: "channels.a.publish",
        severity: 1,
      },
      {
        code: "operation-description",
        message: 'Operation "subscribe" of channel "a" has no "description"',
        path: "channels.a.subscribe",
        severity: 1,
      },
      {
        code: "operation-description",
        message: 'Operation "subscribe" of channel "b" has no "description"',
        path: "channels.b.subscribe",
        severity: 1,
      },
    ])
  })

  it("reads 3.x root and component operations by key", async () => {
    const text = doc3(
      "operations:\n  a: { action: send, traits: { x: 1 } }\n  b: { $ref: '#/components/operations/c' }\ncomponents:\n  operations:\n    c: { action: send }\n",
    )
    expect((await lint(text)).map((result) => result.message)).toEqual([
      'Operation "c" has no "description"',
      'Operation "a" has no "description"',
    ])
  })
})
