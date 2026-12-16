import { describe, expect, it } from "vite-plus/test"
import { operationChannelDeclared } from "../../../../src/native/asyncapi/operations/channel-declared.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(operationChannelDeclared, text)).filter((result) => result.code === "operation-channel-declared")

describe("operation-channel-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(operationChannelDeclared)
  })

  it("reports root operations whose channel is not a root channel, at the channel", async () => {
    const text = doc3(
      "channels:\n  a: { address: a, messages: { m: {} } }\noperations:\n  deep: { action: send, channel: { $ref: '#/channels/a/messages/m' } }\n  ok: { action: send, channel: { $ref: '#/channels/a' } }\n  file: { action: send, channel: { $ref: 'other.yaml#/channels/a' } }\n  none: { action: send }\n  byRef: { $ref: '#/components/operations/c' }\ncomponents:\n  operations:\n    c: { action: send, channel: { $ref: '#/components/channels/x' } }\n  channels:\n    x: { address: x }\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "operation-channel-declared",
        message: 'Operation "deep" refers to a channel outside "channels"',
        path: "operations.deep.channel",
        severity: 0,
      },
    ])
  })

  it("does not run on 2.x documents", async () => {
    expect(await lint(doc2("channels: {}\n"))).toEqual([])
  })
})
