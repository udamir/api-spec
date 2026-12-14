// Locations of `@stoplight/yaml` `getLocationForJsonPath` with merge keys, as offsets: a container value starts after
// its key's colon, a container ends where its last child ends. Paths do not enter aliases, except through merge
// keys; nodes reached through a merged alias are read as Spectral's walk left them (`dereferenceAnchor` copies with
// inner aliases to the anchor replaced by null), which `anchor` tracks. No recursion: merge sources and container
// ends are followed with loops.

import { asOffset, AstNode, itemAt, KIND } from "./node.ts"
import type { YamlNode } from "./node.ts"
import { SelfReferences } from "./self-reference.ts"

/** A node and the anchor of the alias copy it was reached through. */
export interface Located {
  readonly node: YamlNode
  readonly anchor: string | undefined
}

/** Offsets of a node (or of a key): `start` and `end` as the original computes them, missing ones undefined. */
export interface Span {
  /** Offset of the first character. */
  readonly start: number
  /** Offset after the last character. */
  readonly end: number
}

interface Member {
  readonly mapping: YamlNode
  readonly key: YamlNode
  readonly anchor: string | undefined
}

const isNode = (value: unknown): value is YamlNode => typeof value === "object" && value !== null

/** A member for a mapping with a key node; a mapping without one cannot match a path segment. */
const memberOf = (mapping: unknown, anchor: string | undefined): Member | undefined => {
  // a map's children are mappings with a key node: the guard is the original's
  /* v8 ignore next */
  if (!isNode(mapping) || !isNode(mapping.key)) return undefined
  return { mapping, key: mapping.key, anchor }
}

/** The members of a map's mappings with a key. */
const pushMembers = (map: AstNode, anchor: string | undefined, out: Member[]): void => {
  for (const mapping of map.children) {
    const member = memberOf(mapping, anchor)
    /* v8 ignore next */
    if (member !== undefined) out.push(member)
  }
}

/** Segments of a path. */
type Segment = string | number

export class YamlLocator {
  readonly #firstLineEnd: number
  readonly #self: SelfReferences
  readonly #index = new WeakMap<YamlNode, Map<unknown, Member>>()
  /** The segments of the last path found and the node after each (the root first; undefined below an undefined value). */
  readonly #segments: Segment[] = []
  readonly #nodes: (Located | undefined)[]

  /**
   * `firstLineEnd`: entry 0 of `@stoplight/yaml`'s line map (the start of the second line, or the text length + 1),
   * which decides whether the root starts at 0.
   */
  constructor(root: unknown, firstLineEnd: number, self = new SelfReferences(root)) {
    this.#firstLineEnd = firstLineEnd
    this.#self = self
    this.#nodes = [isNode(root) ? { node: root, anchor: undefined } : undefined]
  }

  /** The offsets of the node at `path` (with `closest`, of its deepest existing ancestor). */
  span(path: readonly Segment[], closest: boolean): Span | undefined {
    const found = this.find(path, closest)
    if (found === undefined) return undefined
    return { start: this.#start(found.node), end: this.#end(found.node, found.anchor) }
  }

  /**
   * The offsets of the key of the member at `path` (with `closest`, of its deepest existing ancestor): Redocly's
   * `getAstNodeByPointer` with `reportOnKey`. Undefined for the root and sequence items; a node reached through an
   * alias has the key of the anchor's member.
   */
  keySpan(path: readonly Segment[], closest: boolean): Span | undefined {
    const parent = this.find(path, closest)?.node.parent
    if (!isNode(parent) || parent.kind !== KIND.MAPPING || !isNode(parent.key)) return undefined
    return { start: asOffset(parent.key.start), end: asOffset(parent.key.end) }
  }

  /**
   * `findNodeAtPath`, continued from the nodes of the segments the last path shares: results are located in walk
   * order, and a result's key range right after its range.
   */
  find(path: readonly Segment[], closest: boolean): Located | undefined {
    const segments = this.#segments
    const nodes = this.#nodes
    let common = 0
    while (common < path.length && common < segments.length && segments[common] === path[common]) common++
    segments.length = common
    nodes.length = common + 1
    let current = nodes[common]
    for (let i = common; i < path.length; i++) {
      if (current === undefined) return undefined
      const segment = itemAt(path, i)
      const next = this.#step(current, segment)
      if (next === null) return closest ? current : undefined
      current = next
      segments.push(segment)
      nodes.push(current)
    }
    return current
  }

  /** A child as the alias copy holds it: aliases to the copied anchor and self references are null there. */
  #effective(child: unknown, anchor: string | undefined): unknown {
    if (anchor === undefined || !(child instanceof AstNode) || child.kind !== KIND.ANCHOR_REF) return child
    return child.ref === anchor || (isNode(child.value) && this.#self.has(child)) ? null : child
  }

  /** The child at `segment`; `null` when there is none, `undefined` for an undefined mapping value. */
  #step(current: Located, segment: Segment): Located | undefined | null {
    const { node, anchor } = current
    // a value a tag constructed has no kind, so no children either
    if (!(node instanceof AstNode)) return null
    if (node.kind === KIND.MAP) return this.#member(node, anchor, segment)
    if (node.kind !== KIND.SEQ) return null
    const items = node.children
    const index = Number(segment)
    if (!Number.isInteger(index) || index < 0 || index >= items.length) return null
    const item = this.#effective(items[index], anchor)
    return isNode(item) ? { node: item, anchor } : null
  }

  #member(map: AstNode, anchor: string | undefined, segment: Segment): Located | undefined | null {
    let index = anchor === undefined ? this.#index.get(map) : undefined
    if (index === undefined) {
      index = new Map()
      for (const member of this.#members(map, anchor)) index.set(member.key.value, member)
      if (anchor === undefined) this.#index.set(map, index)
    }
    const member = index.get(segment)
    if (member === undefined) return null
    const value = this.#effective(member.mapping.value, member.anchor)
    if (value === null) return { node: member.key, anchor: member.anchor }
    return isNode(value) ? { node: value, anchor: member.anchor } : undefined
  }

  /** `getMappings`: the members of a map with merge keys expanded in place. */
  #members(map: AstNode, anchor: string | undefined): Member[] {
    const out: Member[] = []
    for (const mapping of map.children) {
      const member = memberOf(mapping, anchor)
      /* v8 ignore next */
      if (member === undefined) continue
      if (member.key.value === "<<") this.#merged(this.#effective(member.mapping.value, anchor), anchor, out)
      else out.push(member)
    }
    return out
  }

  /**
   * `reduceMergeKeys` as the locator reads it: the mappings a merge source contributes, a sequence's sources from
   * the last to the first (so the first wins), an alias followed to its target under the alias's anchor.
   */
  #merged(source: unknown, anchor: string | undefined, out: Member[]): void {
    const stack: [unknown, string | undefined][] = [[source, anchor]]
    for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
      const [value, context] = entry
      if (!(value instanceof AstNode)) continue
      if (value.kind === KIND.SEQ) {
        // pushed so that the last item is handled first
        for (const item of value.children) stack.push([this.#effective(item, context), context])
      } else if (value.kind === KIND.MAP) {
        pushMembers(value, context, out)
      } else if (value.kind === KIND.ANCHOR_REF) {
        stack.push([value.value, value.ref])
      }
    }
  }

  /** `getStartPosition`. */
  #start(node: YamlNode): number {
    const parent = node.parent
    // a constructed root has no parent member: the original reads `kind` of undefined there
    if (parent === undefined) throw new TypeError("Cannot read properties of undefined (reading 'kind')")
    if (parent !== null && parent.kind === KIND.MAPPING) {
      if (parent.value === null) return asOffset(parent.end)
      // a key is a node; a key a tag constructed has no end (0 then)
      /* v8 ignore next */
      if (node.kind !== KIND.SCALAR) return (isNode(parent.key) ? (parent.key.end ?? 0) : 0) + 1
    }
    if (parent === null && this.#firstLineEnd === node.start) return 0
    return asOffset(node.start)
  }

  /** `getEndPosition`: the end of the last child, down to a leaf. */
  #end(node: YamlNode, anchor: string | undefined): number {
    let current = node
    for (;;) {
      const last = this.#lastChild(current, anchor)
      if (last === undefined) break
      current = last
    }
    const parent = current.parent
    if (current.kind === KIND.SCALAR && isNode(parent) && parent.kind === KIND.MAPPING && parent.value === null) {
      return asOffset(parent.end)
    }
    return asOffset(current.end)
  }

  /** The child whose end ends a container: the last item, the mapping value, the last mapping. */
  #lastChild(node: YamlNode, anchor: string | undefined): YamlNode | undefined {
    if (!(node instanceof AstNode)) return undefined
    if (node.kind === KIND.MAPPING) {
      const value = this.#effective(node.value, anchor)
      return isNode(value) ? value : undefined
    }
    if (node.kind !== KIND.SEQ && node.kind !== KIND.MAP) return undefined
    const children = node.children
    if (children.length === 0) return undefined
    const last = this.#effective(children[children.length - 1], anchor)
    return isNode(last) ? last : undefined
  }
}
