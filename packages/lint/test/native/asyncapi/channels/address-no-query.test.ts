import { describe, expect, it } from "vite-plus/test"
import { channelAddressNoQuery } from "../../../../src/native/asyncapi/channels/address-no-query.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc3 } from "../support.ts"

describe("channel-address-no-query", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(channelAddressNoQuery)
  })

  it("reports a 3.x address with a query string at the address", async () => {
    const text = doc3("channels:\n  a: { address: 'users?x=1' }\n  b: { address: users }\n  c: {}\n")
    expect(await lintWith(channelAddressNoQuery, text)).toEqual([
      {
        code: "channel-address-no-query",
        message: 'Channel "users?x=1" contains a query string',
        path: "channels.a.address",
        severity: 0,
      },
    ])
  })
})
