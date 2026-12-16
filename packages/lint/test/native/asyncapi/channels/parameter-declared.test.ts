import { describe, expect, it } from "vite-plus/test"
import { channelParameterDeclared } from "../../../../src/native/asyncapi/channels/parameter-declared.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3, large2, large3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(channelParameterDeclared, text)).filter((result) => result.code === "channel-parameter-declared")

describe("channel-parameter-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(channelParameterDeclared)
  })

  it("reports each undeclared expression of a 2.x channel name once, at the channel", async () => {
    const text = doc2("channels:\n  a/{x}/{y}/{x}:\n    parameters:\n      y: { schema: { type: string } }\n")
    expect(await lint(text)).toEqual([
      {
        code: "channel-parameter-declared",
        message: 'Channel "a/{x}/{y}/{x}" has no parameter "x"',
        path: "channels.a/{x}/{y}/{x}",
        severity: 0,
      },
    ])
  })

  it("reads 3.x addresses at the root and in the components, at the address", async () => {
    const text = doc3(
      "channels:\n  a: { address: 'a.{id}' }\n  b: { address: null }\n  c: { $ref: '#/components/channels/d' }\ncomponents:\n  channels:\n    d: { address: 'd/{k}', parameters: { k: { $ref: '#/components/parameters/k' } } }\n    e: { address: 'e/{k}' }\n  parameters:\n    k: {}\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "channel-parameter-declared",
        message: 'Channel "a.{id}" has no parameter "id"',
        path: "channels.a.address",
        severity: 0,
      },
      {
        code: "channel-parameter-declared",
        message: 'Channel "e/{k}" has no parameter "k"',
        path: "components.channels.e.address",
        severity: 0,
      },
    ])
  })

  it("skips 2.x component channels, references and parameter maps it cannot read", async () => {
    const text = doc2(
      "channels:\n  a/{x}: { $ref: '#/components/channels/c' }\n  b/{x}:\n    parameters: { $ref: '#/components/x' }\n  c/{x}:\n    parameters: [1]\ncomponents:\n  channels:\n    c: {}\n    d/{y}: {}\n",
    )
    expect(await lint(text)).toEqual([])
  })

  it("accepts large and deeply nested documents", async () => {
    expect(await lint(large3())).toEqual([])
    expect(await lint(large2())).toEqual([])
  })
})
