import { describe, expect, it } from "vite-plus/test"
import { messageIdUnique } from "../../../../src/native/asyncapi/messages/id-unique.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3, large2 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(messageIdUnique, text)).filter((result) => result.code === "message-id-unique")

describe("message-id-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(messageIdUnique)
  })

  it("reads operation messages, their oneOf items and component messages where they are written", async () => {
    const text = doc2(
      "channels:\n  a:\n    publish:\n      message:\n        oneOf:\n          - { messageId: x }\n          - { messageId: x }\n          - { $ref: '#/components/messages/M' }\n    subscribe:\n      message: { $ref: '#/components/messages/M' }\n  b: { $ref: '#/components/channels/c' }\n  d:\n    publish: 1\ncomponents:\n  channels:\n    c:\n      subscribe:\n        message: { messageId: y }\n  messages:\n    M: { messageId: y }\n    N: { messageId: 2 }\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "message-id-unique",
        message: 'Message ID "x" is not unique; also used by the message of channel "a"',
        path: "channels.a.publish.message.oneOf.1.messageId",
        severity: 0,
      },
      {
        code: "message-id-unique",
        message: 'Message ID "y" is not unique; also used by the message of channel "c"',
        path: "components.messages.M.messageId",
        severity: 0,
      },
    ])
  })

  it("does not run on 3.x documents and accepts large documents", async () => {
    expect(await lint(doc3("channels: {}\n"))).toEqual([])
    expect(await lint(large2())).toEqual([])
  })
})
