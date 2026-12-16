import { describe, expect, it } from "vite-plus/test"
import { K_NORMAL } from "../../src/core/constants.ts"
import { addIssue, rawSchema, SNode } from "../../src/compile/node.ts"

describe("addIssue", () => {
  it("keeps the first issue of a keyword", () => {
    const node = SNode.of(K_NORMAL, {})
    addIssue(node, "pattern", { missing: false, message: "first" })
    addIssue(node, "pattern", { missing: false, message: "second" })
    addIssue(node, "enum", { missing: false, message: "other" })
    expect([...(node.issues ?? [])]).toEqual([
      ["pattern", { missing: false, message: "first" }],
      ["enum", { missing: false, message: "other" }],
    ])
  })
})

describe("rawSchema", () => {
  it("is the schema object the node was prepared from", () => {
    const raw = { type: "string" }
    expect(rawSchema(SNode.of(K_NORMAL, raw))).toBe(raw)
  })
})
