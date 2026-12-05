// Redocly's walk (design 13 §13.5): a top-level visitor sees each object once per node type (its first visit wins),
// and its visiting order (the members its type tree declares first). The walk contexts and places asked of a node's
// ancestors (`nearest`, `underPaths`, `walkPath`, …) are `./tree/nav.ts`', shared by the v1 rules and their ports.

import { getProp, isObjectLike, type JsonPath } from "@aspec/lint-core"
import { keysOf, resolved } from "./support.ts"

/** Objects a top-level visitor has seen: `first` is true on the first visit of an object (identity). */
export const seenSet = (): { first(value: unknown): boolean } => {
  const seen = new WeakSet<object>()
  return {
    first: (value) => {
      if (!isObjectLike(value) || seen.has(value)) return false
      seen.add(value)
      return true
    },
  }
}

/** Redocly walks the members its type tree declares first, in the tree's order: the root's and a path item's. */
const ROOT_ORDER = [
  "openapi",
  "swagger",
  "info",
  "servers",
  "security",
  "tags",
  "externalDocs",
  "paths",
  "webhooks",
  "components",
]
const METHOD_ORDER = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

/** The index of each member of an object, built once per object (one lookup per operation stays linear). */
const memberIndexes = new WeakMap<object, ReadonlyMap<string, number>>()

const memberIndex = (parent: unknown, key: string): number => {
  /* v8 ignore next -- a walk path's parents are objects */
  if (!isObjectLike(parent)) return -1
  let indexes = memberIndexes.get(parent)
  if (indexes === undefined) {
    indexes = new Map(keysOf(parent).map((name, index) => [name, index]))
    memberIndexes.set(parent, indexes)
  }
  /* v8 ignore next -- a walk path's member is a key of its parent */
  return indexes.get(key) ?? -1
}

/** The rank of each member of a walk path: declared members in Redocly's order, then the others as written. */
export const walkOrder = (root: unknown, path: JsonPath): number[] => {
  let value = root
  return path.map((segment, i) => {
    const parent = resolved(root, value)
    value = getProp(parent, segment)
    const declared = (i === 0 ? ROOT_ORDER : METHOD_ORDER).indexOf(String(segment))
    return declared >= 0 ? declared : 100 + memberIndex(parent, String(segment))
  })
}

/** Orders walk ranks as Redocly's walk meets them (a prefix first). */
export const compareOrder = (left: readonly number[], right: readonly number[]): number => {
  const shared = Math.min(left.length, right.length)
  const difference = left
    .slice(0, shared)
    .map((rank, i) => rank - Number(right[i]))
    .find((value) => value !== 0)
  return difference ?? left.length - right.length
}
