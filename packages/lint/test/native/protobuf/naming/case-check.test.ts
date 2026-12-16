import { describe, expect, it } from "vite-plus/test"
import type { NodeView } from "../../../../src/core/index.ts"
import { keyOf } from "../../../../src/native/protobuf/naming/case-check.ts"

describe("case-check", () => {
  it("names a node by its key", () => {
    expect(keyOf({ key: 7 } as unknown as NodeView)).toBe("7")
  })
})
