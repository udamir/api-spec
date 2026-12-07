// Path-tree keys are escaped (design chapter 16 §16.4.1): `~1` is `/`, `~0` is `~`, `~2` a literal `*`; a key ending in
// an unescaped `*` is a prefix, `/*` any key, `/**` any depth below.

import {
  defineRule,
  escapePathKey,
  toPointer,
  unescapePathKey,
  type NodeView,
  type PathTree,
} from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { Sink } from "../../../src/engine/sink.ts"
import { treeRule } from "../../../src/engine/tree/rules.ts"
import { runTree } from "../../../src/engine/tree/run.ts"

const visited = (root: unknown, paths: (visit: (node: NodeView) => void) => PathTree): string[] => {
  const seen: string[] = []
  const rule = treeRule(
    defineRule({
      id: "probe",
      severity: "hint",
      paths: { unknown: paths((node) => void seen.push(toPointer(node.path))) },
    }),
  )
  runTree({ rules: [rule], tree: undefined, root, sink: new Sink(), sinkTree: "model-raw" })
  return seen
}

describe("escaped path-tree keys", () => {
  it("escapes and unescapes names", () => {
    for (const name of ["a", "/pets/{id}", "x-*", "~1", "**", "a~b/c*"])
      expect(unescapePathKey(escapePathKey(name))).toBe(name)
    expect(escapePathKey("/a~*")).toBe("~1a~0~2")
    expect(unescapePathKey("~01")).toBe("~1")
  })

  it("matches names with slashes, tildes and stars exactly, and prefixes with escapes", () => {
    const root = { paths: { "/pets": 1, "/pets/{id}": 2, "x-*": 3, "x-a": 4, "a~b": 5, "a~c": 6, "*": 7, "0": 8 } }
    const seen = visited(root, (visit) => ({
      "/paths": {
        "/~1pets": { visit },
        "/~1pets~1{id}": { visit },
        "/x-~2": { visit },
        "/a~0*": { visit },
        "/~2": { visit },
        "/0": { visit },
      },
    }))
    expect(seen.toSorted()).toEqual(
      [
        "/paths/0",
        "/paths/~1pets",
        "/paths/~1pets~1{id}",
        "/paths/x-*",
        "/paths/a~0b",
        "/paths/a~0c",
        "/paths/*",
      ].toSorted(),
    )
  })

  it("prefers the longest prefix and an exact key, by their names", () => {
    const root = { a: { "x/y": 1, "x/z": 2, xq: 3 } }
    const tags: string[] = []
    visited(root, () => ({
      "/a": {
        "/x*": { visit: (node) => void tags.push(`short ${String(node.key)}`) },
        "/x~1*": { visit: (node) => void tags.push(`long ${String(node.key)}`) },
        "/x~1z": { visit: (node) => void tags.push(`exact ${String(node.key)}`) },
      },
    }))
    expect(tags).toEqual(["long x/y", "exact x/z", "short xq"])
  })
})
