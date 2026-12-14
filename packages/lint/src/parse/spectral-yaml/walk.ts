// The data of a document: the AST → data walk of `@stoplight/yaml` `parseWithPointers` with Spectral's options (merge
// keys, duplicate keys reported, JSON mode), without recursion: maps, sequences and expanded aliases are frames on an
// explicit stack, each child's value delivered to its frame in the original's order (a key is checked before its
// value is walked, so diagnostics keep Spectral's order). Plain objects instead of ordered-object proxies, the key
// order kept in `orders` where it differs from `Object.keys`. An alias is walked once per anchor name and its value
// shared (`dereferenceAnchor` would copy it per use): the data is a DAG, `size` counts it as the tree Spectral builds.

import { asOffset, AstNode, itemAt, KIND, STYLE } from "./node.ts"
import type { YamlNode } from "./node.ts"
import { MapBuilder } from "./ordered.ts"
import { jsonPathOf } from "./path.ts"
import { scalarData, scalarValue } from "./scalar.ts"
import { SelfReferences } from "./self-reference.ts"

/** A diagnostic of the walk, at the offsets of the node it is about. */
export interface YamlDiagnostic {
  /** `YAMLException` for a duplicate key, `YAMLIncompatibleValue` for a key that is not a string scalar. */
  readonly code: "YAMLException" | "YAMLIncompatibleValue"
  /** `duplicate key`, `mapping key must be a string scalar[ rather than <type>]` (`@stoplight/yaml`'s wording). */
  readonly message: string
  /** 0 for a duplicate key, 1 for an incompatible key (`@stoplight/yaml`'s severities). */
  readonly severity: 0 | 1
  /** The key's path in the data (`@stoplight/yaml`'s `buildJsonPath`). */
  readonly path: (string | number)[]
  /** Offset of the key. */
  readonly start: number
  /** Offset after the key. */
  readonly end: number
}

/**
 * Thrown by `parse` for an alias met again inside its own expansion (an alias that carries an anchor, `- &c *a`, then
 * `*c` inside the node `&a` names): `@stoplight/yaml` recurses there until the stack overflows, so callers that know
 * that overflow as a RangeError get one.
 */
export class AliasCycleError extends RangeError {
  /** `anchor`: the alias's anchor name. */
  constructor(anchor: string) {
    super(`Alias *${anchor} expands into itself`)
    this.name = "AliasCycleError"
  }
}

interface Memo {
  readonly value: unknown
  readonly size: number
  /** How deep the value nests maps and sequences. */
  readonly depth: number
}

type Entry = readonly [string, unknown]

const FRAME = { MAP: 0, SEQ: 1, ALIAS: 2 } as const

/** The node of a frame not in use. */
const NO_NODE = new AstNode(KIND.MAP, -1, -1, undefined)
const PENDING: unique symbol = Symbol("pending")
type Value = unknown

/** A map, a sequence or an expanded alias being walked (pooled per depth). */
class WalkFrame {
  type = 0
  /** MAP, SEQ: the container. */
  node: AstNode = NO_NODE
  /** ALIAS: the anchored node and the alias name. */
  target: YamlNode = NO_NODE
  name = ""
  anchor: string | undefined = undefined
  index = 0
  readonly map = new MapBuilder()
  items: unknown[] = []
  /** The key whose value is being walked (undefined while a merge source is), and whether the map had it already. */
  key: string | undefined = undefined
  exists = false
  /** ALIAS: the value walked, the target's memo as it was when the walk started, and the size before it. */
  result: unknown = undefined
  memo: Map<string, Memo> | undefined = undefined
  before = 0
  /** ALIAS: the document's depth before the expansion. */
  deepest = 0
}

const isNode = (value: unknown): value is YamlNode => typeof value === "object" && value !== null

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

export class YamlWalker {
  readonly diagnostics: YamlDiagnostic[] = []
  readonly orders = new WeakMap<object, readonly string[]>()
  hasRefs = false
  /** Nodes of the data as a tree: what Spectral materializes, aliases counted once per use. */
  size = 0
  /** The deepest nesting of maps and sequences in the data read as a tree (an alias counted where it is used). */
  depth = 0
  /** Maps and sequences open on the current path. */
  #containers = 0
  readonly #memo = new Map<YamlNode, Map<string, Memo>>()
  /** Alias expansions in progress: target → anchor names. */
  readonly #open = new Map<YamlNode, Set<string>>()
  readonly #self: SelfReferences
  readonly #frames: WalkFrame[] = []
  #depth = 0

  /** `self`: the document's self-reference answers, shared with its locator. */
  constructor(root: unknown, self = new SelfReferences(root)) {
    this.#self = self
  }

  /** The data of `root`. */
  value(root: unknown): unknown {
    let value = this.#enter(root, undefined)
    for (;;) {
      if (value === PENDING) {
        value = this.#advance(this.#top())
        continue
      }
      if (this.#depth === 0) return value
      const frame = this.#top()
      this.#deliver(frame, value)
      value = this.#advance(frame)
    }
  }

  #top(): WalkFrame {
    return itemAt(this.#frames, this.#depth - 1)
  }

  #push(type: number, node: AstNode, anchor: string | undefined): WalkFrame {
    const frame = (this.#frames[this.#depth] ??= new WalkFrame())
    this.#depth++
    frame.type = type
    frame.node = node
    frame.anchor = anchor
    frame.index = 0
    return frame
  }

  /** `value(node, anchor)`: a scalar's value now, a container or an alias expansion as a new frame. */
  #enter(node: unknown, anchor: string | undefined): Value {
    // a value a tag constructed has no kind: null, as any node of an unknown kind
    if (!(node instanceof AstNode)) return node === undefined ? undefined : null
    switch (node.kind) {
      case KIND.MAP:
        this.size++
        this.#opened()
        this.#push(FRAME.MAP, node, anchor).map.reset()
        return PENDING
      case KIND.SEQ:
        this.size++
        this.#opened()
        this.#push(FRAME.SEQ, node, anchor).items = []
        return PENDING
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
  #child(node: unknown, anchor: string | undefined): Value {
    if (anchor !== undefined && node instanceof AstNode && node.kind === KIND.ANCHOR_REF) {
      if (node.ref === anchor || (isNode(node.value) && this.#self.has(node))) return null
    }
    return this.#enter(node, anchor)
  }

  #alias(node: AstNode): Value {
    const target = node.value
    if (!isNode(target)) return target === undefined ? undefined : null
    const anchor = node.ref
    const byAnchor = this.#memo.get(target)
    const known = byAnchor?.get(anchor)
    if (known !== undefined) {
      this.size += known.size
      this.depth = Math.max(this.depth, this.#containers + known.depth)
      return known.value
    }
    this.#enterExpansion(target, anchor)
    const frame = this.#push(FRAME.ALIAS, NO_NODE, undefined)
    frame.target = target
    frame.name = anchor
    frame.memo = byAnchor
    frame.before = this.size
    // the expansion's own depth is measured from here, then folded into the document's
    frame.deepest = this.depth
    this.depth = this.#containers
    return PENDING
  }

  #enterExpansion(target: YamlNode, anchor: string): void {
    let names = this.#open.get(target)
    if (names === undefined) {
      names = new Set()
      this.#open.set(target, names)
    }
    if (names.has(anchor)) throw new AliasCycleError(anchor)
    names.add(anchor)
  }

  /** A map or sequence opens on the current path. */
  #opened(): void {
    this.#containers++
    if (this.#containers > this.depth) this.depth = this.#containers
  }

  /** A child's value into its frame. */
  #deliver(frame: WalkFrame, value: unknown): void {
    if (frame.type === FRAME.SEQ) frame.items.push(value)
    else if (frame.type === FRAME.ALIAS) frame.result = value
    else if (frame.key === undefined) frame.map.merge(mergeEntries(value, this.orders))
    else frame.map.setExplicit(frame.key, value, frame.exists)
  }

  /** The next child of a frame (values delivered until one needs a frame), or the frame's finished value. */
  #advance(frame: WalkFrame): Value {
    if (frame.type === FRAME.SEQ) return this.#nextItem(frame)
    if (frame.type === FRAME.MAP) return this.#nextMapping(frame)
    if (frame.index === 0) {
      frame.index = 1
      return this.#enter(frame.target, frame.name)
    }
    return this.#finishAlias(frame)
  }

  #nextItem(frame: WalkFrame): Value {
    const children = frame.node.children
    while (frame.index < children.length) {
      const item = children[frame.index++]
      const value = item === null ? null : this.#child(item, frame.anchor)
      if (value === PENDING) return PENDING
      frame.items.push(value)
    }
    this.#depth--
    this.#containers--
    return frame.items
  }

  #nextMapping(frame: WalkFrame): Value {
    const children = frame.node.children
    while (frame.index < children.length) {
      const mapping = children[frame.index++]
      const value = this.#mapping(frame, mapping)
      if (value === PENDING) return PENDING
      if (value !== SKIP) this.#deliver(frame, value)
    }
    this.#depth--
    this.#containers--
    return frame.map.finish(this.orders)
  }

  /** One mapping of a map: its key checked, then its value walked (SKIP for a mapping without a usable key). */
  #mapping(frame: WalkFrame, item: unknown): Value {
    // a map's children are mappings with a key node: the guard is the original's
    /* v8 ignore next */
    if (!isNode(item) || !isNode(item.key)) return SKIP
    const keyNode = item.key
    const key = this.#key(keyNode)
    if (key === undefined) return SKIP
    if (key === "<<") {
      frame.key = undefined
    } else {
      if (key === "$ref") this.hasRefs = true
      const exists = frame.map.has(key)
      if (frame.map.isDuplicate(key, exists)) this.#report(keyNode, "YAMLException", "duplicate key")
      frame.key = key
      frame.exists = exists
    }
    return this.#child(item.value, frame.anchor)
  }

  /** The memo entry once the target is walked (into a new memo when there was none at the start, as the original). */
  #finishAlias(frame: WalkFrame): Value {
    this.#depth--
    const value = frame.result
    const byAnchor = frame.memo ?? new Map<string, Memo>()
    const base = this.#containers
    byAnchor.set(frame.name, { value, size: this.size - frame.before, depth: this.depth - base })
    this.depth = Math.max(this.depth, frame.deepest)
    this.#memo.set(frame.target, byAnchor)
    this.#open.get(frame.target)?.delete(frame.name)
    frame.memo = undefined
    frame.result = undefined
    frame.target = NO_NODE
    return value
  }

  /** `validateMappingKey` and the key text; `undefined` skips the mapping. */
  #key(keyNode: YamlNode): string | undefined {
    if (!(keyNode instanceof AstNode) || keyNode.kind !== KIND.SCALAR) {
      this.#report(keyNode, "YAMLIncompatibleValue", "mapping key must be a string scalar")
      return undefined
    }
    const value = scalarValue(keyNode)
    if (typeof value !== "string") {
      const type = (keyNode.style & STYLE.NULL_VALUE) !== 0 ? "null" : typeof value
      this.#report(keyNode, "YAMLIncompatibleValue", `mapping key must be a string scalar rather than ${type}`)
    }
    return String(value)
  }

  #report(node: YamlNode, code: YamlDiagnostic["code"], message: string): void {
    const severity = code === "YAMLException" ? 0 : 1
    const path = jsonPathOf(node)
    this.diagnostics.push({ code, message, severity, path, start: asOffset(node.start), end: asOffset(node.end) })
  }
}

const SKIP: unique symbol = Symbol("skip")
