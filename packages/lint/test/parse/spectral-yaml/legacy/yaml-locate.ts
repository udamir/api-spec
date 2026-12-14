// e0d0fb4 copy (test oracle): `@stoplight/yaml` semantics over yaml-ast-parser's tree, as @api-spec/lint's adapters
// implemented them before the loader of `src/parse/spectral-yaml/`; the locator reports offsets instead of line ranges.

// Locations of `@stoplight/yaml` `getLocationForJsonPath` with merge keys: a container value starts after its key's
// colon, a container ends where its last child ends. Paths do not enter aliases, except through merge keys; nodes
// reached through a merged alias are read as Spectral's walk left them (`dereferenceAnchor` copies with inner aliases
// to the anchor replaced by null), which `anchor` tracks.

import { itemAt } from "./core.ts"
import type { JsonPath, Offsets, Segment } from "./core.ts"
import type { OffsetIndex as LineIndex } from "./core.ts"
import { isNode, isSelfReference, KIND, nodeOf } from "./yaml-ast.ts"
import type { YNode } from "./yaml-ast.ts"

/** A node and the anchor of the alias copy it was reached through. */
interface Located {
  readonly node: YNode
  readonly anchor: string | undefined
}

interface Member {
  readonly mapping: YNode
  readonly key: YNode
  readonly anchor: string | undefined
}

/** A member for a mapping with a key node; a mapping without one cannot match a path segment. */
const memberOf = (mapping: unknown, anchor: string | undefined): Member | undefined => {
  if (!isNode(mapping)) return undefined
  const key = nodeOf(mapping.key)
  return key === undefined ? undefined : { mapping, key, anchor }
}

/** A child as the alias copy holds it: aliases to the copied anchor and self references are null there. */
const effective = (child: unknown, anchor: string | undefined): unknown => {
  if (anchor === undefined || !isNode(child) || child.kind !== KIND.ANCHOR_REF) return child
  return child.referencesAnchor === anchor || (isNode(child.value) && isSelfReference(child)) ? null : child
}

/** `reduceMergeKeys`: the mappings a merge source contributes, the first source last (so it wins). */
const mergedMembers = (source: unknown, anchor: string | undefined, out: Member[]): void => {
  const node = nodeOf(source)
  if (node === undefined) return
  if (node.kind === KIND.SEQ) {
    const items = node.items ?? []
    for (let i = items.length - 1; i >= 0; i--) mergedMembers(effective(items[i], anchor), anchor, out)
  } else if (node.kind === KIND.MAP) {
    for (const mapping of node.mappings ?? []) pushMember(out, memberOf(mapping, anchor))
  } else if (node.kind === KIND.ANCHOR_REF) {
    mergedMembers(node.value, node.referencesAnchor, out)
  }
}

/** `getMappings`: the members of a map with merge keys expanded in place. */
const members = (map: YNode, anchor: string | undefined): Member[] => {
  const out: Member[] = []
  for (const mapping of map.mappings ?? []) {
    const member = memberOf(mapping, anchor)
    if (member !== undefined && member.key.value === "<<")
      mergedMembers(effective(member.mapping.value, anchor), anchor, out)
    else pushMember(out, member)
  }
  return out
}

const pushMember = (out: Member[], member: Member | undefined): void => {
  if (member !== undefined) out.push(member)
}

const indexOf = (entries: readonly Member[]): Map<unknown, Member> => {
  const index = new Map<unknown, Member>()
  for (const entry of entries) index.set(entry.key.value, entry)
  return index
}

const lastOf = (children: readonly unknown[] | undefined, anchor: string | undefined): YNode | undefined =>
  children === undefined || children.length === 0 ? undefined : nodeOf(effective(children[children.length - 1], anchor))

export class YamlLocator {
  readonly #lines: LineIndex
  readonly #index = new WeakMap<YNode, Map<unknown, Member>>()

  /** The segments of the last path found and the node after each (the root first; undefined below an undefined value). */
  readonly #segments: Segment[] = []
  readonly #nodes: (Located | undefined)[]

  constructor(root: YNode | undefined, lines: LineIndex) {
    this.#lines = lines
    this.#nodes = [root === undefined ? undefined : { node: root, anchor: undefined }]
  }

  range(path: JsonPath, closest: boolean): Offsets | undefined {
    const found = this.find(path, closest)
    if (found === undefined) return undefined
    return this.#lines.range(this.#start(found.node), this.#end(found.node, found.anchor))
  }

  /**
   * The range of the key of the member at `path` (with `closest`, of its deepest existing ancestor): Redocly's
   * `getAstNodeByPointer` with `reportOnKey`. Undefined for the root and sequence items. A node reached through an
   * alias has the key of the anchor's member.
   */
  keyRange(path: JsonPath, closest: boolean): Offsets | undefined {
    const parent = this.find(path, closest)?.node.parent
    const key = parent?.kind === KIND.MAPPING ? nodeOf(parent.key) : undefined
    return key === undefined ? undefined : this.#lines.range(key.startPosition, key.endPosition)
  }

  /**
   * `findNodeAtPath`, continued from the nodes of the segments the last path shares: results are located in walk
   * order, and a result's key range right after its range.
   */
  find(path: JsonPath, closest: boolean): Located | undefined {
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

  /** The child at `segment`; `null` when there is none, `undefined` for an undefined mapping value. */
  #step(current: Located, segment: Segment): Located | undefined | null {
    const { node, anchor } = current
    if (node.kind === KIND.MAP) return this.#member(node, anchor, segment)
    if (node.kind !== KIND.SEQ) return null
    const items = node.items ?? []
    const index = Number(segment)
    if (!Number.isInteger(index) || index < 0 || index >= items.length) return null
    const item = nodeOf(effective(items[index], anchor))
    return item === undefined ? null : { node: item, anchor }
  }

  #member(map: YNode, anchor: string | undefined, segment: Segment): Located | undefined | null {
    let index = anchor === undefined ? this.#index.get(map) : undefined
    if (index === undefined) {
      index = indexOf(members(map, anchor))
      if (anchor === undefined) this.#index.set(map, index)
    }
    const member = index.get(segment)
    if (member === undefined) return null
    const value = effective(member.mapping.value, member.anchor)
    if (value === null) return { node: member.key, anchor: member.anchor }
    const node = nodeOf(value)
    return node === undefined ? undefined : { node, anchor: member.anchor }
  }

  /** `getStartPosition`. */
  #start(node: YNode): number {
    const parent = node.parent
    if (parent !== null && parent.kind === KIND.MAPPING) {
      if (parent.value === null) return parent.endPosition
      if (node.kind !== KIND.SCALAR) return (nodeOf(parent.key)?.endPosition ?? 0) + 1
    }
    if (parent === null && this.#lines.lineMapEntry(0) === node.startPosition) return 0
    return node.startPosition
  }

  /** `getEndPosition`. */
  #end(node: YNode, anchor: string | undefined): number {
    const last = this.#lastChild(node, anchor)
    if (last !== undefined) return this.#end(last, anchor)
    const parent = node.parent
    if (node.kind === KIND.SCALAR && parent?.kind === KIND.MAPPING && parent.value === null) return parent.endPosition
    return node.endPosition
  }

  /** The child whose end ends a container: the last item, the mapping value, the last mapping. */
  #lastChild(node: YNode, anchor: string | undefined): YNode | undefined {
    if (node.kind === KIND.SEQ) return lastOf(node.items, anchor)
    if (node.kind === KIND.MAPPING) return nodeOf(effective(node.value, anchor))
    return node.kind === KIND.MAP ? lastOf(node.mappings, anchor) : undefined
  }
}
