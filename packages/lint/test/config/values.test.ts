import { describe, expect, it } from "vite-plus/test"
import { items, members } from "../../src/config/values.ts"

describe("values", () => {
  it("reads members and items, empty for other shapes", () => {
    expect(members({ a: 1 })).toEqual({ a: 1 })
    expect(members(1)).toEqual({})
    expect(items([1])).toEqual([1])
    expect(items("x")).toEqual([])
  })
})
