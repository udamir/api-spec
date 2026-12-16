import { describe, expect, it } from "vite-plus/test"
import { lineMapOf } from "../../src/parse/lines.ts"

describe("lineMapOf", () => {
  it("ends lines at \\n, \\r\\n and a lone \\r", () => {
    expect(lineMapOf("a\nb\nc").starts).toEqual([0, 2, 4])
    expect(lineMapOf("a\r\nb\rc\nd").starts).toEqual([0, 3, 5, 7])
    expect(lineMapOf("a\r\nb").position(4)).toEqual({ line: 1, character: 1 })
  })
})
