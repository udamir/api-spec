// The jsonc tree on visitor call sequences the parser does not make today (its guards follow `@stoplight/json`).

import { describe, expect, it } from "vite-plus/test"
import type { RawDiagnostic } from "../../src/parse/diagnostics.ts"
import { JsoncTree } from "../../src/parse/jsonc-tree.ts"

const token = { tokenOffset: 0, tokenLength: 1, tokenLine: 0, tokenCharacter: 0 }

describe("JsoncTree", () => {
  it("drops a value without a key in an object and skips duplicate checks outside an object", () => {
    const tree = new JsoncTree()
    const diagnostics: RawDiagnostic[] = []
    tree.begin("object", token)
    tree.literal(1, token)
    tree.property("a", token, diagnostics)
    tree.property("a", token, diagnostics)
    tree.literal(2, token)
    tree.end(token)
    expect(tree.data).toEqual({ a: 2 })
    expect(diagnostics).toEqual([])
  })
  it("ignores a property inside an array", () => {
    const tree = new JsoncTree()
    tree.begin("array", token)
    tree.property("a", token, [])
    tree.literal(1, token)
    tree.end(token)
    expect(tree.data).toEqual([1])
  })
})
