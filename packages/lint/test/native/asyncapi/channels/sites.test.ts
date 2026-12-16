import { describe, expect, it } from "vite-plus/test"
import { channelPaths, channelSite } from "../../../../src/native/asyncapi/channels/sites.ts"

const visit = (): void => undefined

const node = (members: Record<string, unknown>) => members as never

describe("channel sites", () => {
  it("reads the address of 2.x root channels by key and of 3.x channels by member", () => {
    expect(channelSite(node({ value: {}, key: "a/{b}", path: ["channels", "a/{b}"], version: "async2" }))).toEqual({
      address: "a/{b}",
      channel: {},
      at: [],
    })
    expect(
      channelSite(node({ value: {}, key: "c", path: ["components", "channels", "c"], version: "async2" })),
    ).toBeUndefined()
    expect(
      channelSite(node({ value: { address: "x" }, key: "c", path: ["channels", "c"], version: "async3" })),
    ).toEqual({
      address: "x",
      channel: { address: "x" },
      at: ["address"],
    })
    expect(
      channelSite(node({ value: { address: null }, key: "c", path: ["channels", "c"], version: "async3" })),
    ).toBeUndefined()
    expect(
      channelSite(node({ value: { $ref: "#/x" }, key: "c", path: ["channels", "c"], version: "async3" })),
    ).toBeUndefined()
  })

  it("visits the root and component channels", () => {
    expect(channelPaths(visit)).toEqual({
      "/channels": { "/*": { visit } },
      "/components": { "/channels": { "/*": { visit } } },
    })
  })
})
