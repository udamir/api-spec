import { describe, expect, it } from "vite-plus/test"
import { channelAddressNoTrailingSlash } from "../../../../src/native/asyncapi/channels/address-no-trailing-slash.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2 } from "../support.ts"

describe("channel-address-no-trailing-slash", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(channelAddressNoTrailingSlash)
  })

  it("reports 2.x channel names ending with a slash, not the root channel", async () => {
    const text = doc2("channels:\n  users/: {}\n  /: {}\n  orders: {}\n")
    expect(await lintWith(channelAddressNoTrailingSlash, text)).toEqual([
      {
        code: "channel-address-no-trailing-slash",
        message: 'Channel "users/" ends with "/"',
        path: "channels.users/",
        severity: 1,
      },
    ])
  })
})
