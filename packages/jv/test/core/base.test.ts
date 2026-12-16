import { describe, expect, it } from "vite-plus/test"
import {
  errorMessage,
  escapePointerToken,
  fromPointer,
  getProp,
  isObject,
  isObjectLike,
  isPlainObject,
  isString,
  itemAt,
  objectFromEntries,
  unescapePointerToken,
} from "../../src/core/base.ts"

describe("base helpers", () => {
  it("reads checked indexes", () => {
    expect(itemAt([1, 2], 1)).toBe(2)
    expect(() => itemAt([1], 1)).toThrow(RangeError)
    expect(() => itemAt([1], -1)).toThrow(RangeError)
  })

  it("prints errors", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom")
    expect(errorMessage(42)).toBe("42")
  })

  it("guards JSON values", () => {
    expect(isObjectLike([])).toBe(true)
    expect(isObjectLike(null)).toBe(false)
    expect(isObject({})).toBe(true)
    expect(isObject([])).toBe(false)
    expect(isObject(null)).toBe(false)
    expect(isPlainObject({})).toBe(true)
    expect(isPlainObject(Object.create(null))).toBe(true)
    expect(isPlainObject(new Map())).toBe(false)
    expect(isPlainObject("x")).toBe(false)
    expect(isString("x")).toBe(true)
    expect(isString(1)).toBe(false)
  })

  it("reads own members only", () => {
    expect(getProp({ a: 1 }, "a")).toBe(1)
    expect(getProp({}, "toString")).toBeUndefined()
    expect(getProp("a", "length")).toBeUndefined()
    expect(getProp([5], 0)).toBe(5)
  })

  it("builds objects with own __proto__ members", () => {
    const out = objectFromEntries([
      ["__proto__", 1],
      ["a", 2],
    ])
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(Object.keys(out)).toEqual(["__proto__", "a"])
    expect(getProp(out, "__proto__")).toBe(1)
  })

  it("escapes and parses pointers", () => {
    expect(escapePointerToken("a/b~c")).toBe("a~1b~0c")
    expect(escapePointerToken("ab")).toBe("ab")
    expect(unescapePointerToken("a~1b~0c")).toBe("a/b~c")
    expect(unescapePointerToken("ab")).toBe("ab")
    expect(fromPointer("")).toEqual([])
    expect(fromPointer("#")).toEqual([])
    expect(fromPointer("/a~1b/0")).toEqual(["a/b", "0"])
    expect(fromPointer("#/a%20b/%E0%A4%A")).toEqual(["a b", "%E0%A4%A"])
    expect(fromPointer("a")).toEqual(["a"])
  })
})
