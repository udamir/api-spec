// Paths to nodes of a scanned JSON tree (json-scan.ts) and back. A member is found by its key (the last of repeated
// keys, whose value is the one read), an item by its index; a path segment reads as an index in an array when it is
// a non-negative integer or its decimal text, and as a key (its text) in an object.

import { itemAt } from "../core/index.ts"
import type { JsonPath, Segment } from "../core/index.ts"
import { NODE } from "./json-scan.ts"
import type { JsonTree } from "./json-scan.ts"

/** Containers with more children than this get a lookup table on first use. */
const SCAN_LIMIT = 16

const INDEX = /^(?:0|[1-9]\d*)$/

/** The index a segment names in an array, or -1. */
export const indexOf = (segment: Segment): number => {
  if (typeof segment === "number") return Number.isInteger(segment) && segment >= 0 ? segment : -1
  return INDEX.test(segment) ? Number(segment) : -1
}

/** The key a segment names in an object. */
export const keyOf = (segment: Segment): string => (typeof segment === "number" ? String(segment) : segment)

/** Lookups over a scanned tree. */
export class JsonTreeIndex {
  readonly #tree: JsonTree
  readonly #members = new Map<number, Map<string, number>>()
  readonly #items = new Map<number, number[]>()

  constructor(tree: JsonTree) {
    this.#tree = tree
  }

  /** The children of a container, in text order. */
  children(id: number): number[] {
    const tree = this.#tree
    const out: number[] = []
    const end = tree.next(id)
    for (let child = id + 1; child < end; child = tree.next(child)) out.push(child)
    return out
  }

  /** The child of `id` that `segment` names, or -1. */
  child(id: number, segment: Segment): number {
    const tree = this.#tree
    const kind = tree.kind(id)
    if (kind === NODE.ARRAY) {
      const index = indexOf(segment)
      return index === -1 ? -1 : this.#item(id, index)
    }
    if (kind !== NODE.OBJECT) return -1
    const key = keyOf(segment)
    const table = this.#members.get(id)
    if (table !== undefined) return table.get(key) ?? -1
    let found = -1
    let count = 0
    const end = tree.next(id)
    for (let child = id + 1; child < end; child = tree.next(child)) {
      if (tree.key[child] === key) found = child
      count++
    }
    if (count > SCAN_LIMIT)
      this.#members.set(id, new Map(this.children(id).map((child) => [itemAt(tree.key, child), child])))
    return found
  }

  #item(id: number, index: number): number {
    const items = this.#items.get(id)
    if (items !== undefined) return items[index] ?? -1
    const tree = this.#tree
    const end = tree.next(id)
    let at = 0
    for (let child = id + 1; child < end; child = tree.next(child), at++) {
      if (at === index) return child
      if (at === SCAN_LIMIT) {
        const all = this.children(id)
        this.#items.set(id, all)
        return all[index] ?? -1
      }
    }
    return -1
  }

  /** The node at `path`; with `closest`, the deepest existing node on it; else -1 when it does not exist. */
  find(path: JsonPath, closest: boolean): number {
    let id = 0
    for (const segment of path) {
      const child = this.child(id, segment)
      if (child === -1) return closest ? id : -1
      id = child
    }
    return id
  }

  /** The path of a node. */
  pathOf(id: number): JsonPath {
    const tree = this.#tree
    const path: Segment[] = []
    for (let node = id, parent = tree.parent(node); parent !== -1; node = parent, parent = tree.parent(node)) {
      if (tree.kind(parent) === NODE.OBJECT) path.push(itemAt(tree.key, node))
      else path.push(this.children(parent).indexOf(node))
    }
    return path.toReversed()
  }
}
