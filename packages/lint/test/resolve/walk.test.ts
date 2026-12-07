import { describe, expect, it } from "vite-plus/test"
import { existingDepth, isRef, lastIndexOf, refOf } from "../../src/resolve/walk.ts"

describe("walk helpers", () => {
  it("recognizes reference nodes", () => {
    expect(isRef({ $ref: "#/a" })).toBe(true)
    expect(isRef({ $ref: 1 })).toBe(false)
    expect(isRef([{ $ref: "#/a" }])).toBe(false)
    expect(isRef(null)).toBe(false)
    expect(refOf({ $ref: "#/a" })).toBe("#/a")
  })

  it("measures the existing prefix of a path, own members only", () => {
    const data = { a: { b: [1, { c: 2 }] } }
    expect(existingDepth(data, ["a", "b", 1, "c"])).toBe(4)
    expect(existingDepth(data, ["a", "x", "c"])).toBe(1)
    expect(existingDepth(data, ["a", "b", 0, "c"])).toBe(3)
    expect(existingDepth(data, ["toString"])).toBe(0)
    expect(existingDepth(data, [])).toBe(0)
  })

  it("finds the last equal segment", () => {
    expect(lastIndexOf(["a", "b", "a"], "a")).toBe(2)
    expect(lastIndexOf(["a", 1], 1)).toBe(1)
    expect(lastIndexOf(["a", 1], "1")).toBe(-1)
  })
})
