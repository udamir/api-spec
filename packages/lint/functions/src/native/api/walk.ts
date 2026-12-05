// Redocly's walk on the model (design 13 §13.5): a top-level visitor sees each object once per node type (its first
// visit wins), a nested visitor `P: { X }` sees the X nodes of the first X level below an active P. The model visits
// a shared object once per scope with the parent of its first referencing site; these helpers answer the same
// questions from a node's ancestors.

import { getProp, isObjectLike, type JsonPath, type ModelNode } from "@aspec/lint-core"
import { keysOf, referencedFrom, resolved } from "./support.ts"

/** The nearest ancestor of `kind`; undefined when none, or when an ancestor of a `stop` kind comes first. */
export const nearest = (node: ModelNode, kind: string, stop: readonly string[] = []): ModelNode | undefined => {
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent()) {
    if (parent.kind === kind) return parent
    if (stop.includes(parent.kind)) return undefined
  }
  return undefined
}

/** Some ancestor (or the node) satisfies the test. */
export const within = (node: ModelNode, test: (ancestor: ModelNode) => boolean): boolean => {
  for (let current: ModelNode | undefined = node; current !== undefined; current = current.parent())
    if (test(current)) return true
  return false
}

/** Below `paths` (Redocly's `Paths` visitor context). */
export const underPaths = (node: ModelNode): boolean => within(node, (ancestor) => ancestor.kind === "oas:Paths")

/** Below `webhooks` (3.1+) or Redocly's 3.0 `x-webhooks` (Redocly's `WebhooksMap` visitor context). */
export const underWebhooks = (node: ModelNode): boolean =>
  within(node, (ancestor) => ancestor.path[0] === "webhooks" || ancestor.path[0] === "x-webhooks")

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

/** Where Redocly's walk meets a node: the referencing site of each node reached through `$ref`. */
export const walkPath = (node: ModelNode): JsonPath => {
  const site = referencedFrom(node)
  if (site !== undefined) return walkPath(site)
  const parent = node.parent()
  return parent === undefined ? node.path : [...walkPath(parent), ...node.path.slice(parent.path.length)]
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
