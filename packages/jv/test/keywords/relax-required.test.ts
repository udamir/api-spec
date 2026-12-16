import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"

describe("readOnly relaxing", () => {
  it("keeps required names without a property schema", () => {
    const doc = { s: { type: "object", required: ["a", "x"], properties: { a: { readOnly: true } } } }
    const v = new DocumentValidator(doc)
    const node = v.nodeAt("/s")
    if (node === undefined) throw new Error("no node")
    const outcome = v.check(node, {}, { scope: "request" })
    expect(Array.isArray(outcome) ? outcome.map((e) => e.params["missingProperty"]) : outcome).toEqual(["x"])
  })
})
