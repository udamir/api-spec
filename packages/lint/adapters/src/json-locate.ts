// Lookups on a scanned JSON tree under the rules of Spectral's two parsers:
// - `yaml` (`@stoplight/yaml`, which Spectral's CLI uses for every root document): the last duplicate wins, a container
//   value starts one character after its key, a non-empty container ends where its last child ends;
// - `json` (`@stoplight/json` `getLocationForJsonPath`): the first duplicate wins, ranges are the tokens, and path
//   segments that read as integers are looked up as such (`""` reads as `0`).

import { itemAt } from "@api-spec/lint-core"
import type { JsonPath, Segment } from "@api-spec/lint-core"
import type { JsonTree } from "./json-scan.ts"
import { NODE } from "./json-scan.ts"

export type Flavor = "yaml" | "json"

/** A lookup rule: a flavor, or `data` (what `getPath` on the data finds: the last duplicate, any segment type). */
export type Lookup = Flavor | "data"

interface MemberIndex {
  readonly first: Map<string, number>
  readonly last: Map<string, number>
}

interface Trail {
  readonly segments: Segment[]
  readonly nodes: number[]
}

export class JsonTreeIndex {
  readonly tree: JsonTree
  readonly #members = new Map<number, MemberIndex>()
  readonly #items = new Map<number, number[]>()
  /** Per lookup, the segments of the last path found and the node after each (the root first). */
  readonly #trails: Partial<Record<Lookup, Trail>> = {}

  constructor(tree: JsonTree) {
    this.tree = tree
  }

  children(id: number): number[] {
    let items = this.#items.get(id)
    if (items === undefined) {
      items = []
      const tree = this.tree
      for (let child = id + 1; child < tree.next(id); child = tree.next(child)) items.push(child)
      this.#items.set(id, items)
    }
    return items
  }

  /** The member of an object with `key`: the last one, or with `first` the first one; -1 when there is none. */
  member(id: number, key: string, first: boolean): number {
    let index = this.#members.get(id)
    if (index === undefined) {
      index = { first: new Map(), last: new Map() }
      for (const child of this.children(id)) {
        const name = itemAt(this.tree.key, child)
        if (!index.first.has(name)) index.first.set(name, child)
        index.last.set(name, child)
      }
      this.#members.set(id, index)
    }
    return (first ? index.first : index.last).get(key) ?? -1
  }

  item(id: number, index: number): number {
    const items = this.children(id)
    return index < items.length ? itemAt(items, index) : -1
  }

  /** Keys of an object in the order of Spectral's ordered objects: a repeated key moves to the end. */
  keys(id: number): string[] {
    const order: string[] = []
    for (const child of this.children(id)) {
      const key = itemAt(this.tree.key, child)
      const at = order.indexOf(key)
      if (at !== -1) order.splice(at, 1)
      order.push(key)
    }
    return order
  }

  /** The path of a node, from the root. */
  pathOf(id: number): JsonPath {
    const tree = this.tree
    const path: Segment[] = []
    for (let node = id, up = tree.parent(id); up !== -1; node = up, up = tree.parent(up)) {
      path.unshift(tree.kind(up) === NODE.OBJECT ? itemAt(tree.key, node) : this.children(up).indexOf(node))
    }
    return path
  }

  /** The child at `segment` with the lookup rules of `flavor`; -1 when there is none. */
  child(id: number, segment: Segment, lookup: Lookup): number {
    const kind = this.tree.kind(id)
    if (lookup === "json") return this.#jsoncChild(id, kind, segment)
    if (kind === NODE.OBJECT) {
      if (lookup === "data") return this.member(id, String(segment), false)
      return typeof segment === "string" ? this.member(id, segment, false) : -1
    }
    if (kind !== NODE.ARRAY) return -1
    const index = Number(segment)
    return Number.isInteger(index) && index >= 0 ? this.item(id, index) : -1
  }

  #jsoncChild(id: number, kind: number, segment: Segment): number {
    const number = Number(segment)
    const step: Segment = Number.isInteger(number) ? number : segment
    if (typeof step === "string" || kind !== NODE.ARRAY) {
      return kind === NODE.OBJECT ? this.member(id, String(step), true) : -1
    }
    return step >= 0 ? this.item(id, step) : -1
  }

  /**
   * The node at `path`, or with `closest` its deepest existing ancestor; -1 when there is none. The walk continues
   * from the nodes of the segments the last path of the lookup shares: results are located in walk order, and a
   * result's key range right after its range.
   */
  find(path: JsonPath, closest: boolean, lookup: Lookup): number {
    const trail = (this.#trails[lookup] ??= { segments: [], nodes: [0] })
    const { segments, nodes } = trail
    let common = 0
    while (common < path.length && common < segments.length && segments[common] === path[common]) common++
    segments.length = common
    nodes.length = common + 1
    let node = itemAt(nodes, common)
    for (let i = common; i < path.length; i++) {
      const segment = itemAt(path, i)
      const next = this.child(node, segment, lookup)
      if (next === -1) return closest ? node : -1
      node = next
      segments.push(segment)
      nodes.push(node)
    }
    return node
  }

  /** Where a node ends for `@stoplight/yaml`: at its last descendant when it is a non-empty container. */
  yamlEnd(id: number): number {
    let node = id
    for (let children = this.children(node); children.length > 0; children = this.children(node)) {
      node = itemAt(children, children.length - 1)
    }
    return this.tree.end(node)
  }

  /** Where a node starts for `@stoplight/yaml`; `firstLineEnd` is its `lineMap[0]`. */
  yamlStart(id: number, firstLineEnd: number): number {
    const start = this.tree.start(id)
    const keyEnd = this.tree.keyEnd(id)
    if (keyEnd !== -1 && this.tree.kind(id) !== NODE.SCALAR) return keyEnd + 1
    return id === 0 && start === firstLineEnd ? 0 : start
  }
}
