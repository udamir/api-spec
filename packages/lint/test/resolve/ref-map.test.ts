import { describe, expect, it } from "vite-plus/test"
import { DepGraph } from "../../src/resolve/dep-graph.ts"
import {
  crawlReferences,
  entryDereference,
  SCAN_DEPTH_LIMIT,
  type Crawl,
  type ExternalRefs,
} from "../../src/resolve/ref-map.ts"

const NO_EXTERNAL: ExternalRefs = { node: () => undefined, resolved: () => false }

const nested = (levels: number, leaf: unknown): unknown => {
  let data = leaf
  for (let i = 0; i < levels; i++) data = { a: data }
  return data
}

describe("entryDereference's reference scan", () => {
  it("finds a reference at the nesting limit", () => {
    const data = { target: {}, deep: nested(SCAN_DEPTH_LIMIT - 1, { $ref: "#/target" }) }
    const crawl: Crawl = { pointers: new DepGraph(), stems: new DepGraph(), external: [] }
    crawlReferences(crawl, data)
    expect(crawl.pointers.dependenciesOf(`#/deep${"/a".repeat(SCAN_DEPTH_LIMIT - 1)}`)).toEqual(["#/target"])
  })

  it("stops with a RangeError beyond the nesting limit, as at the stack limit", () => {
    expect(() => entryDereference({ deep: nested(SCAN_DEPTH_LIMIT + 1, 1) }, NO_EXTERNAL)).toThrow(RangeError)
  })

  it("stops with a RangeError on data with a cycle", () => {
    const schema: Record<string, unknown> = { type: "object" }
    schema["self"] = schema
    expect(() => entryDereference({ schema }, NO_EXTERNAL)).toThrow(RangeError)
  })
})
