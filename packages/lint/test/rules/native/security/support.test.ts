import { describe, expect, it } from "vite-plus/test"
import { deref } from "../../../../src/rules/native/security/support.ts"

describe("deref", () => {
  const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: 1, loop: { $ref: "#/loop" }, gone: { $ref: "#/none" } }

  it("follows chains of local references", () => {
    expect(deref(root, { value: root.a, path: ["a"] })).toEqual({ value: 1, path: ["c"] })
  })

  it("stops at a cycle, an unresolved or an external reference", () => {
    expect(deref(root, { value: root.loop, path: ["x"] })).toEqual({ value: root.loop, path: ["loop"] })
    expect(deref(root, { value: root.gone, path: ["gone"] })).toEqual({ value: root.gone, path: ["gone"] })
    const external = { $ref: "other.yaml#/a" }
    expect(deref(root, { value: external, path: ["e"] })).toEqual({ value: external, path: ["e"] })
  })
})
