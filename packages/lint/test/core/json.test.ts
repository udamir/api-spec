import { describe, expect, it } from "vite-plus/test"
import {
  getArray,
  getObject,
  getProp,
  getString,
  hasOwn,
  isObject,
  isObjectLike,
  isPlainObject,
  isString,
  objectFromEntries,
  setOwn,
} from "../../src/core/json.ts"

describe("json guards", () => {
  it("classifies values", () => {
    expect(isObjectLike([])).toBe(true)
    expect(isObjectLike(null)).toBe(false)
    expect(isObject({})).toBe(true)
    expect(isObject([])).toBe(false)
    expect(isPlainObject(Object.create(null))).toBe(true)
    expect(isPlainObject(new Date())).toBe(false)
    expect(isPlainObject("x")).toBe(false)
    expect(isString("x")).toBe(true)
  })

  it("reads own members only", () => {
    const value = { a: "s", o: { x: 1 }, l: [1], n: 1 }
    expect(hasOwn(value, "a")).toBe(true)
    expect(getProp(value, "toString")).toBeUndefined()
    expect(getProp("text", "length")).toBeUndefined()
    expect(getString(value, "a")).toBe("s")
    expect(getString(value, "n")).toBeUndefined()
    expect(getObject(value, "o")).toEqual({ x: 1 })
    expect(getObject(value, "l")).toBeUndefined()
    expect(getArray(value, "l")).toEqual([1])
    expect(getArray(value, "o")).toBeUndefined()
  })

  it("builds objects with __proto__ as an own key", () => {
    const out = objectFromEntries([
      ["__proto__", 1],
      ["a", 2],
    ])
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(Object.keys(out)).toEqual(["__proto__", "a"])
    const target: Record<string, number> = {}
    setOwn(target, "b", 3)
    expect(target).toEqual({ b: 3 })
  })
})
