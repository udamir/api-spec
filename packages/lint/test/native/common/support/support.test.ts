import { describe, expect, it } from "vite-plus/test"
import type { NodeView, RuleContext } from "../../../../src/core/index.ts"
import { resolveLocal } from "../../../../src/native/common/support/resolve.ts"
import { onObjects } from "../../../../src/native/common/support/visit.ts"

describe("resolveLocal", () => {
  it("follows chains of local references and stops on a cycle", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: 1, x: { $ref: "#/y" }, y: { $ref: "#/x" } }
    expect(resolveLocal(root, { $ref: "#/a" })).toBe(1)
    expect(resolveLocal(root, { $ref: "#/x" })).toBeUndefined()
    expect(resolveLocal(root, { $ref: "other.yaml" })).toEqual({ $ref: "other.yaml" })
  })
})

describe("onObjects", () => {
  it("visits only nodes whose value is an object", () => {
    const seen: unknown[] = []
    const visit = onObjects((value) => seen.push(value))
    const ctx = {} as RuleContext
    visit({ value: { a: 1 } } as unknown as NodeView, ctx)
    visit({ value: 3 } as unknown as NodeView, ctx)
    expect(seen).toEqual([{ a: 1 }])
  })
})
