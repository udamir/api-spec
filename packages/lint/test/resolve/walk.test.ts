import { describe, expect, it } from "vite-plus/test"
import { isRef } from "../../src/resolve/walk.ts"

describe("walk helpers", () => {
  it("recognizes reference nodes", () => {
    expect(isRef({ $ref: "#/a" })).toBe(true)
    expect(isRef({ $ref: 1 })).toBe(false)
    expect(isRef([{ $ref: "#/a" }])).toBe(false)
    expect(isRef(null)).toBe(false)
  })
})
