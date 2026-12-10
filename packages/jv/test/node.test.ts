import { describe, expect, it } from "vite-plus/test"
import { K_NORMAL } from "../src/constants.ts"
import { addIssue, SNode } from "../src/node.ts"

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
