import { describe, expect, it } from "vite-plus/test"
import { operationMessageInChannel } from "../../../../src/native/asyncapi/operations/message-in-channel.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc3, large3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(operationMessageInChannel, text)).filter((result) => result.code === "operation-message-in-channel")

const CHANNELS =
  "channels:\n  a:\n    address: a\n    messages:\n      m: { payload: { type: string } }\n  b: { $ref: '#/components/channels/b' }\n"

describe("operation-message-in-channel", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(operationMessageInChannel)
  })

  it("reports listed messages that are not messages of the operation's channel", async () => {
    const text = doc3(
      `${CHANNELS}operations:\n  o:\n    action: send\n    channel: { $ref: '#/channels/a' }\n    messages:\n      - $ref: '#/channels/a/messages/m'\n      - $ref: '#/channels/a/messages/missing'\n      - $ref: '#/channels/b/messages/n'\n      - $ref: 'other.yaml#/m'\n      - { payload: {} }\n`,
    )
    expect(await lint(text)).toEqual([
      {
        code: "operation-message-in-channel",
        message: 'Message "#/channels/a/messages/missing" is not a message of channel "a"',
        path: "operations.o.messages.1",
        severity: 0,
      },
      {
        code: "operation-message-in-channel",
        message: 'Message "#/channels/b/messages/n" is not a message of channel "a"',
        path: "operations.o.messages.2",
        severity: 0,
      },
    ])
  })

  it("accepts messages named through the references the channel leads through", async () => {
    const text = doc3(
      `${CHANNELS}operations:\n  o:\n    action: send\n    channel: { $ref: '#/channels/b' }\n    messages:\n      - $ref: '#/channels/b/messages/n'\n      - $ref: '#/components/channels/b/messages/n'\ncomponents:\n  channels:\n    b: { address: b, messages: { n: {} } }\n`,
    )
    expect(await lint(text)).toEqual([])
  })

  it("checks inline and component replies against their own channel", async () => {
    const text = doc3(
      `${CHANNELS}operations:\n  o:\n    action: send\n    channel: { $ref: '#/channels/a' }\n    reply:\n      channel: { $ref: '#/channels/a' }\n      messages: [ { $ref: '#/components/messages/x' } ]\n  p:\n    action: send\n    channel: { $ref: '#/channels/a' }\n    reply: { $ref: '#/components/replies/r' }\ncomponents:\n  messages:\n    x: {}\n  replies:\n    r:\n      channel: { $ref: '#/channels/a' }\n      messages: [ { $ref: '#/components/messages/x' } ]\n    s:\n      messages: [ { $ref: '#/components/messages/x' } ]\n  operations:\n    q:\n      action: receive\n      channel: { $ref: '#/channels/a' }\n      messages: [ { $ref: '#/components/messages/x' } ]\n`,
    )
    expect((await lint(text)).map((result) => result.path)).toEqual([
      "components.operations.q.messages.0",
      "components.replies.r.messages.0",
      "operations.o.reply.messages.0",
    ])
  })

  it("skips operations whose channel or messages cannot be read", async () => {
    const text = doc3(
      "channels:\n  a: { address: a, messages: { $ref: '#/x' } }\n  c: { address: c }\n  d: { $ref: '#/channels/d' }\noperations:\n  o1: { action: send, channel: { $ref: '#/channels/a' }, messages: [ { $ref: '#/x' } ] }\n  o2: { action: send, channel: { $ref: '#/nowhere' }, messages: [ { $ref: '#/x' } ] }\n  o3: { action: send, channel: { $ref: '#' }, messages: [ { $ref: '#/x' } ] }\n  o4: { action: send, channel: { $ref: 'file.yaml' }, messages: [ { $ref: '#/x' } ] }\n  o5: { action: send, channel: { $ref: '#/channels/a' } }\n  o6: { action: send, channel: { $ref: '#/channels/d' }, messages: [ { $ref: '#/x' } ] }\n  o7: { action: send, messages: [ { $ref: '#/x' } ] }\n",
    )
    expect(await lint(text)).toEqual([])
    const empty = doc3(
      "channels:\n  c: { address: c }\noperations:\n  o: { action: send, channel: { $ref: '#/channels/c' }, messages: [ { $ref: '#/x' } ] }\n",
    )
    expect((await lint(empty)).map((result) => result.message)).toEqual([
      'Message "#/x" is not a message of channel "c"',
    ])
  })

  it("accepts large documents", async () => {
    expect(await lint(large3())).toEqual([])
  })
})
