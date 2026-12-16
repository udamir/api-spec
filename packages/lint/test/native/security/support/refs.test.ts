import { describe, expect, it } from "vite-plus/test"
import { resolveLocal } from "../../../../src/native/security/support/refs.ts"

const root = {
  a: { $ref: "#/b" },
  b: { $ref: "#/c" },
  c: { value: 1 },
  loop: { $ref: "#/loop" },
  "x/y": { value: 2 },
}

describe("resolveLocal", () => {
  it("follows chains of local references", () => {
    expect(resolveLocal(root, { $ref: "#/a" })).toEqual({ value: 1 })
    expect(resolveLocal(root, { $ref: "#/x~1y" })).toEqual({ value: 2 })
  })

  it("keeps values without a local reference", () => {
    expect(resolveLocal(root, { value: 3 })).toEqual({ value: 3 })
    expect(resolveLocal(root, { $ref: "other.yaml#/a" })).toEqual({ $ref: "other.yaml#/a" })
    expect(resolveLocal(root, 4)).toBe(4)
  })

  it("gives undefined for missing targets and cycles", () => {
    expect(resolveLocal(root, { $ref: "#/missing" })).toBeUndefined()
    expect(resolveLocal(root, { $ref: "#/loop" })).toBeUndefined()
  })
})
