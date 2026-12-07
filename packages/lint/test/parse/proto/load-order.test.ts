import { describe, expect, it } from "vite-plus/test"
import { documentImports, joinOrders, loadOrder } from "../../../src/parse/proto/load-order.ts"

describe("loadOrder", () => {
  it("puts each file after its imports, depth first, and skips files outside the build", () => {
    const graph: Record<string, string[]> = {
      "a.proto": ["c.proto", "b.proto", "missing.proto"],
      "b.proto": ["c.proto", "d.proto"],
      "c.proto": ["a.proto"],
      "d.proto": [],
      "e.proto": ["d.proto"],
    }
    expect(loadOrder(["a.proto", "e.proto", "b.proto"], (file) => graph[file])).toEqual([
      "c.proto",
      "d.proto",
      "b.proto",
      "a.proto",
      "e.proto",
    ])
  })

  it("reads imports from the document's files, else from the fallback", () => {
    const document = { files: { "a.proto": { imports: ["b.proto", 3] }, "c.proto": {} } }
    const importsOf = documentImports(document, (file) => (file === "b.proto" ? ["c.proto"] : undefined))
    expect([importsOf("a.proto"), importsOf("b.proto"), importsOf("c.proto"), importsOf("d.proto")]).toEqual([
      ["b.proto"],
      ["c.proto"],
      [],
      undefined,
    ])
  })

  it("joins the orders of consecutive builds where each file is first seen", () => {
    expect(joinOrders([["x", "a"], ["x", "y", "b"], []])).toEqual(["x", "a", "y", "b"])
  })
})
