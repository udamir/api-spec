import { describe, expect, it } from "vite-plus/test"
import { indexOf, JsonTreeIndex, keyOf } from "../../src/parse/json-locate.ts"
import { scanJson } from "../../src/parse/json-scan.ts"

describe("paths over a scanned JSON tree", () => {
  it("reads segments as indexes and keys", () => {
    expect([indexOf(0), indexOf(3), indexOf("12"), indexOf("012"), indexOf("-1"), indexOf(-1), indexOf(1.5)]).toEqual([
      0, 3, 12, -1, -1, -1, -1,
    ])
    expect([keyOf("a"), keyOf(7)]).toEqual(["a", "7"])
  })

  it("finds nodes and gives their paths back, the last of repeated keys", () => {
    const text = `{"a": [10, {"b": 1, "b": 2}], "c": [${Array.from({ length: 30 }, (_, i) => i).join(",")}]}`
    const index = new JsonTreeIndex(scanJson(text))
    const b = index.find(["a", 1, "b"], false)
    expect(text.slice(scanJson(text).start(b), scanJson(text).end(b))).toBe("2")
    expect(index.pathOf(b)).toEqual(["a", 1, "b"])
    const item = index.find(["c", 25], false)
    expect(index.pathOf(item)).toEqual(["c", 25])
    expect(index.find(["c", 25], false)).toBe(item)
    expect(index.find(["c", 30], false)).toBe(-1)
    const twenty = new JsonTreeIndex(scanJson(`[${Array.from({ length: 20 }, (_, i) => i).join(",")}]`))
    expect(twenty.find([25], false)).toBe(-1)
    expect(index.find(["c", 29, "x"], true)).toBe(index.find(["c", 29], false))
    expect(index.find(["x"], false)).toBe(-1)
    expect(index.children(index.find(["a"], false))).toHaveLength(2)
    expect(index.pathOf(0)).toEqual([])
  })
})
