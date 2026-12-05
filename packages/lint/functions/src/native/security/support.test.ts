import { describe, expect, it } from "vite-plus/test"
import type { NativeRuleContext } from "@aspec/lint-core"
import { deref, rootOf } from "./support.ts"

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

describe("rootOf", () => {
  it("is the bundle, else the document as written", () => {
    const context = { document: { data: 1 } } as unknown as NativeRuleContext
    expect(rootOf(context)).toBe(1)
    expect(rootOf({ ...context, root: 2 })).toBe(2)
  })
})
