import { describe, expect, it } from "vite-plus/test"
import { channelParameterInAddress } from "../../../../src/native/asyncapi/channels/parameter-in-address.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(channelParameterInAddress, text)).filter((result) => result.code === "channel-parameter-in-address")

describe("channel-parameter-in-address", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(channelParameterInAddress)
  })

  it("reports 3.x parameters the address does not name, at the parameter", async () => {
    const text = doc3(
      "channels:\n  a:\n    address: 'a/{id}'\n    parameters:\n      id: {}\n      other: { $ref: '#/components/parameters/p' }\ncomponents:\n  parameters:\n    p: {}\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "channel-parameter-in-address",
        message: 'Parameter "other" does not appear in channel "a/{id}"',
        path: "channels.a.parameters.other",
        severity: 0,
      },
    ])
  })

  it("skips channels without an address and without readable parameters", async () => {
    const text = doc3(
      "channels:\n  a:\n    parameters: { id: {} }\n  b:\n    address: b\n    parameters: { $ref: '#/x' }\n",
    )
    expect(await lint(text)).toEqual([])
    expect(await lint(doc2("channels:\n  a: {}\n"))).toEqual([])
  })
})
