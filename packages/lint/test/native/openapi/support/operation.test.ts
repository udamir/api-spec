import { describe, expect, it } from "vite-plus/test"
import type { NodeView } from "../../../../src/core/index.ts"
import { effectiveParameters } from "../../../../src/native/openapi/support/operation.ts"

describe("effectiveParameters", () => {
  it("gives the operation's own parameters when it has no path item", () => {
    const node = {
      parent: () => undefined,
      value: { parameters: [{ name: "q", in: "query" }] },
      writtenPath: ["x"],
    } as unknown as NodeView
    expect(effectiveParameters({}, node).map((item) => [item.name, item.in])).toEqual([["q", "query"]])
  })
})
