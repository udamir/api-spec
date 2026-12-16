import { describe, expect, it } from "vite-plus/test"
import { deepClone, iterativeClone } from "../../../src/examples/check/deep-clone.ts"

describe("deep clone of JSON data", () => {
  it("copies like structuredClone, shared objects shared", () => {
    const shared = { s: [1, "x", null, true] }
    const data = { a: shared, b: [shared, { c: 2 }], d: "v" }
    const copy = iterativeClone(data) as typeof data
    expect(copy).toEqual(structuredClone(data))
    expect(copy).not.toBe(data)
    expect(copy.a).toBe(copy.b[0])
    expect(copy.a).not.toBe(shared)
    expect(iterativeClone(5)).toBe(5)
    expect(deepClone(data)).toEqual(data)
  })

  it("copies data nested deeper than structuredClone's stack", () => {
    let deep: unknown = 1
    for (let i = 0; i < 200_000; i++) deep = [deep]
    const copy = deepClone({ deep }) as { deep: unknown }
    let depth = 0
    for (let at: unknown = copy.deep; Array.isArray(at); at = at[0]) depth++
    expect(depth).toBe(200_000)
    expect(() => deepClone({ f: () => 1 })).toThrow()
  })
})
