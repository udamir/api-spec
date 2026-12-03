// Defensive paths of the YAML walk and locator on hand-built ASTs: shapes yaml-ast-parser does not produce today
// (a map without mappings, a mapping without a key, an INCLUDE_REF node, a scalar without text).

import { describe, expect, it } from "vite-plus/test"
import { LineIndex } from "./lines.ts"
import { isSelfReference, KIND, scalarValue } from "./yaml-ast.ts"
import type { YNode } from "./yaml-ast.ts"
import { YamlLocator } from "./yaml-locate.ts"
import { buildJsonPath, YamlWalker } from "./yaml-walk.ts"

type Mutable = { -readonly [K in keyof YNode]: YNode[K] }

const node = (kind: number, members: Partial<Mutable> = {}): Mutable => ({
  kind,
  startPosition: 0,
  endPosition: 1,
  parent: null,
  ...members,
})

const adopt = (parent: Mutable, ...children: (Mutable | null | undefined)[]): void => {
  for (const child of children) if (child) child.parent = parent
}

describe("yaml-ast helpers", () => {
  it("reads a scalar without text as null and finds self references up the parents", () => {
    expect(scalarValue(node(KIND.SCALAR, { plainScalar: true }))).toBeNull()
    const map = node(KIND.MAP, { anchorId: "a" })
    const other = node(KIND.MAP, { anchorId: "b" })
    const alias = node(KIND.ANCHOR_REF, { referencesAnchor: "a" })
    adopt(other, alias)
    adopt(map, other)
    expect(isSelfReference(alias)).toBe(true)
    expect(isSelfReference(node(KIND.ANCHOR_REF, { referencesAnchor: "a" }))).toBe(false)
  })
})

describe("buildJsonPath", () => {
  it("follows Spectral's quirks for keyless mappings and scalars in sequences", () => {
    const mapping = node(KIND.MAPPING)
    const value = node(KIND.SCALAR, { value: "v" })
    mapping.value = value
    adopt(mapping, value)
    expect(buildJsonPath(value)).toEqual(["undefined"])
    const seq = node(KIND.SEQ)
    const item = node(KIND.SCALAR, { value: "x" })
    adopt(seq, item)
    expect(buildJsonPath(item)).toEqual([-1])
    seq.items = [item]
    expect(buildJsonPath(item)).toEqual([0])
    const map = node(KIND.MAP)
    const inner = node(KIND.SEQ, { items: [] })
    adopt(seq, map)
    adopt(map, inner)
    expect(buildJsonPath(inner)).toEqual([])
  })
})

describe("YamlWalker on unusual nodes", () => {
  it("walks maps and sequences without children, keyless and empty mappings, aliases without names", () => {
    const walker = new YamlWalker()
    expect(walker.value(node(KIND.MAP), undefined)).toEqual({})
    expect(walker.value(node(KIND.SEQ), undefined)).toEqual([])
    expect(walker.value(node(KIND.MAP, { mappings: [null, node(KIND.MAPPING)] }), undefined)).toEqual({})
    expect(walker.value(node(5), undefined)).toBeNull()
    expect(walker.value(undefined, undefined)).toBeUndefined()
    const target = node(KIND.SCALAR, { value: "t", plainScalar: true })
    expect(walker.value(node(KIND.ANCHOR_REF, { value: target }), undefined)).toBe("t")
    expect(walker.value(node(KIND.ANCHOR_REF, { value: target }), undefined)).toBe("t")
  })
})

describe("YamlLocator on unusual nodes", () => {
  const lines = new LineIndex("0123456789\n0123456789\n")

  it("finds nothing in an empty document and stops at an undefined mapping value", () => {
    expect(new YamlLocator(undefined, lines).range([], false)).toBeUndefined()
    expect(new YamlLocator(undefined, lines).range(["a"], true)).toBeUndefined()
    const key = node(KIND.SCALAR, { value: "a" })
    const mapping = node(KIND.MAPPING, { key })
    const map = node(KIND.MAP, { mappings: [null, mapping], startPosition: 3 })
    adopt(mapping, key)
    adopt(map, mapping)
    const locator = new YamlLocator(map, lines)
    expect(locator.range(["a"], false)).toBeUndefined()
    expect(locator.range(["a", "b"], true)).toBeUndefined()
    expect(locator.range([], false)?.start).toEqual({ line: 0, character: 3 })
  })

  it("reads maps and sequences without children and merges of unusual sources", () => {
    const empty = new YamlLocator(node(KIND.MAP), lines)
    expect(empty.range(["a"], true)?.end).toEqual({ line: 0, character: 1 })
    const seq = new YamlLocator(node(KIND.SEQ), lines)
    expect(seq.range([0], true)?.end).toEqual({ line: 0, character: 1 })
    const holes = node(KIND.SEQ, { items: [undefined] })
    expect(new YamlLocator(holes, lines).range([0], true)?.end).toEqual({ line: 0, character: 1 })
    const mergeKey = node(KIND.SCALAR, { value: "<<" })
    const source = node(KIND.SEQ, { items: [node(KIND.SCALAR), node(KIND.MAP), node(KIND.SEQ), null] })
    const merge = node(KIND.MAPPING, { key: mergeKey, value: source })
    const map = node(KIND.MAP, { mappings: [merge, node(KIND.MAP)] })
    adopt(merge, mergeKey, source)
    adopt(map, merge)
    expect(new YamlLocator(map, lines).range(["x"], true)?.start).toEqual({ line: 0, character: 0 })
  })

  it("starts a container value after its key even without a key node", () => {
    const value = node(KIND.MAP, { startPosition: 5, endPosition: 6 })
    const mapping = node(KIND.MAPPING, { value, key: node(KIND.SCALAR, { value: "k" }) })
    const keyless = node(KIND.MAPPING, { value })
    const root = node(KIND.MAP, { mappings: [mapping] })
    adopt(root, mapping)
    adopt(mapping, value)
    expect(new YamlLocator(root, lines).range(["k"], false)?.start).toEqual({ line: 0, character: 2 })
    adopt(keyless, value)
    expect(new YamlLocator(root, lines).range(["k"], false)?.start).toEqual({ line: 0, character: 1 })
  })
})

describe("YamlLocator merges", () => {
  it("skips null mappings of a merged map", () => {
    const lines = new LineIndex("0123456789\n")
    const mergeKey = node(KIND.SCALAR, { value: "<<" })
    const source = node(KIND.MAP, { mappings: [null] })
    const merge = node(KIND.MAPPING, { key: mergeKey, value: source })
    const map = node(KIND.MAP, { mappings: [merge] })
    adopt(merge, mergeKey, source)
    adopt(map, merge)
    expect(new YamlLocator(map, lines).range(["x"], false)).toBeUndefined()
  })
})
