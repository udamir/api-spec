// e0d0fb4 copy (test oracle): `@stoplight/yaml` semantics over yaml-ast-parser's tree, as @api-spec/lint's adapters
// implemented them before the loader of `src/parse/spectral-yaml/`; the locator reports offsets instead of line ranges.

// AST → data walk of `@stoplight/yaml` `parseWithPointers` with Spectral's options (merge keys, duplicate keys
// reported, JSON mode). Plain objects instead of ordered-object proxies; the source key order is kept in `orders`
// only where it differs from `Object.keys`. An alias is walked once per anchor and its value shared (see README).

import { hasOwn } from "./core.ts"
import type { JsonPath, Segment, SeverityNumber } from "./core.ts"
import { OrderedObject } from "./ordered.ts"
import { isNode, isSelfReference, KIND, nodeOf, scalarData, scalarValue } from "./yaml-ast.ts"
import type { YNode } from "./yaml-ast.ts"

/** A walk diagnostic: offsets are converted to a range by the caller. */
export interface WalkDiagnostic {
  readonly code: "YAMLException" | "YAMLIncompatibleValue"
  readonly message: string
  readonly severity: SeverityNumber
  readonly path: JsonPath
  readonly start: number
  readonly end: number
}

interface Memo {
  readonly value: unknown
  readonly size: number
}

type Entry = readonly [string, unknown]

/** `@stoplight/yaml` `buildJsonPath`: the path of a node, from its parents. */
export const buildJsonPath = (start: YNode): Segment[] => {
  const path: Segment[] = []
  let previous: YNode = start
  let node: YNode | null = start
  while (node !== null) {
    if (node.kind === KIND.SCALAR) path.unshift(segment(node.value))
    else if (node.kind === KIND.MAPPING) mappingStep(node, previous, path)
    else if (node.kind === KIND.SEQ) sequenceStep(node, previous, path)
    previous = node
    node = node.parent
  }
  return path
}

/** A key as Spectral's path holds it: the scalar text. */
const segment = (value: unknown): Segment => String(value)

const mappingStep = (node: YNode, previous: YNode, path: Segment[]): void => {
  if (previous === node.key) return
  const key = segment(nodeOf(node.key)?.value)
  const value = nodeOf(node.value)
  if (path.length > 0 && value !== undefined && value.value === path[0]) path[0] = key
  else path.unshift(key)
}

const sequenceStep = (node: YNode, previous: YNode, path: Segment[]): void => {
  const index = (node.items ?? []).indexOf(previous)
  if (previous.kind === KIND.SCALAR) path[0] = index
  else if (index !== -1) path.unshift(index)
}

/** Own entries the way `Object.keys` + `Object.assign` read a merge source. */
const entriesOf = (value: unknown, orders: WeakMap<object, readonly string[]>): Entry[] => {
  if (typeof value === "string") return Array.from({ length: value.length }, (_, i) => [String(i), value.charAt(i)])
  if (typeof value !== "object" || value === null) return []
  const keys = orders.get(value) ?? Object.keys(value)
  return keys.map((key) => [key, Reflect.get(value, key)])
}

/** `reduceMergeKeys`: a sequence merges left to right with the first source winning; a single value merges as is. */
const mergeEntries = (merged: unknown, orders: WeakMap<object, readonly string[]>): Entry[] => {
  if (!Array.isArray(merged)) return typeof merged === "object" ? entriesOf(merged, orders) : []
  const byKey = new Map<string, unknown>()
  for (const item of merged)
    for (const [key, value] of entriesOf(item, orders)) if (!byKey.has(key)) byKey.set(key, value)
  return [...byKey]
}

/** A map under construction: explicit keys seen so far decide duplicates (merged keys do not count). */
class MapBuilder extends OrderedObject {
  seen: Set<string> | undefined

  isDuplicate(key: string): boolean {
    return this.seen === undefined ? hasOwn(this.out, key) : this.seen.has(key)
  }

  /** `container[key] = value` then `pushKey`: an explicit key always ends up last. */
  setExplicit(key: string, value: unknown): void {
    this.seen?.add(key)
    this.moveToEnd(key)
    this.assign(key, value)
  }

  /** `Object.assign(container, reduced)`. */
  merge(entries: readonly Entry[]): void {
    this.seen ??= new Set(Object.keys(this.out))
    for (const [key, value] of entries) this.assign(key, value)
  }
}

export class YamlWalker {
  readonly diagnostics: WalkDiagnostic[] = []
  readonly orders = new WeakMap<object, readonly string[]>()
  hasRefs = false
  /** Nodes of the data as a tree: what Spectral materializes, aliases counted once per use. */
  size = 0
  readonly #memo = new Map<YNode, Map<string, Memo>>()

  /** The data of `node`; `anchor` is the anchor whose alias is being expanded (its copy nulls inner aliases). */
  value(node: unknown, anchor: string | undefined): unknown {
    if (!isNode(node)) return node === undefined ? undefined : null
    switch (node.kind) {
      case KIND.MAP:
        this.size++
        return this.#map(node, anchor)
      case KIND.SEQ:
        this.size++
        return this.#sequence(node, anchor)
      case KIND.SCALAR:
        this.size++
        return scalarData(node)
      case KIND.ANCHOR_REF:
        return this.#alias(node)
      default:
        return null
    }
  }

  /** A child inside an expanded alias: `dereferenceAnchor` replaced aliases to the anchor and self references by null. */
  #child(node: unknown, anchor: string | undefined): unknown {
    if (anchor !== undefined && isNode(node) && node.kind === KIND.ANCHOR_REF) {
      if (node.referencesAnchor === anchor || (isNode(node.value) && isSelfReference(node))) return null
    }
    return this.value(node, anchor)
  }

  #alias(node: YNode): unknown {
    const target = node.value
    if (!isNode(target)) return this.value(target, undefined)
    const anchor = node.referencesAnchor ?? ""
    let byAnchor = this.#memo.get(target)
    const known = byAnchor?.get(anchor)
    if (known !== undefined) {
      this.size += known.size
      return known.value
    }
    const before = this.size
    const value = this.value(target, anchor)
    byAnchor ??= new Map()
    byAnchor.set(anchor, { value, size: this.size - before })
    this.#memo.set(target, byAnchor)
    return value
  }

  #sequence(node: YNode, anchor: string | undefined): unknown[] {
    return (node.items ?? []).map((item) => (item === null ? null : this.#child(item, anchor)))
  }

  #map(node: YNode, anchor: string | undefined): Record<string, unknown> {
    const builder = new MapBuilder()
    for (const item of node.mappings ?? []) {
      const mapping = nodeOf(item)
      const keyNode = nodeOf(mapping?.key)
      if (mapping === undefined || keyNode === undefined) continue
      const key = this.#key(keyNode)
      if (key === undefined) continue
      if (key === "<<") {
        builder.merge(mergeEntries(this.#child(mapping.value, anchor), this.orders))
        continue
      }
      this.#member(builder, keyNode, key)
      builder.setExplicit(key, this.#child(mapping.value, anchor))
    }
    return builder.finish(this.orders)
  }

  /** Checks an explicit key before its value is walked, so diagnostics keep Spectral's order. */
  #member(builder: MapBuilder, keyNode: YNode, key: string): void {
    if (key === "$ref") this.hasRefs = true
    if (builder.isDuplicate(key)) this.#report(keyNode, "YAMLException", "duplicate key")
  }

  /** `validateMappingKey` and the key text; `undefined` skips the mapping. */
  #key(keyNode: YNode): string | undefined {
    if (keyNode.kind !== KIND.SCALAR) {
      this.#report(keyNode, "YAMLIncompatibleValue", "mapping key must be a string scalar")
      return undefined
    }
    const value = scalarValue(keyNode)
    if (typeof value !== "string") {
      const type = keyNode.valueObject === null ? "null" : typeof value
      this.#report(keyNode, "YAMLIncompatibleValue", `mapping key must be a string scalar rather than ${type}`)
    }
    return String(value)
  }

  #report(node: YNode, code: WalkDiagnostic["code"], message: string): void {
    const severity = code === "YAMLException" ? 0 : 1
    const path = buildJsonPath(node)
    this.diagnostics.push({ code, message, severity, path, start: node.startPosition, end: node.endPosition })
  }
}
