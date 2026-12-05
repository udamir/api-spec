// Navigation of the tree ports of the native API rules (design chapter 16 §16.8.3, stage T1): what the v1 rules ask of
// model nodes (`../walk.ts`, `../support.ts`), asked of the node view and its parents (`parent(kind)`), whose chain
// passes through `$ref` sites as the model's does. The node view and its parents are both `Place`s.

import { getString, isPathPrefix, type JsonPath, type Segment } from "@aspec/lint-core"

/** A kind node as the node view and its parent chain show it. */
export interface Place {
  readonly kind: string
  readonly value: unknown
  readonly key: Segment | undefined
  readonly path: JsonPath
  parent(kind?: string): Place | undefined
}

/** The document the node is in: the value of the topmost kind node. */
export const rootOf = (node: Place): unknown => {
  let top = node
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent()) top = parent
  return top.value
}

/** The nearest ancestor of `kind`; undefined when none, or when an ancestor of a `stop` kind comes first. */
export const nearest = (node: Place, kind: string, stop: readonly string[] = []): Place | undefined => {
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent()) {
    if (parent.kind === kind) return parent
    if (stop.includes(parent.kind)) return undefined
  }
  return undefined
}

/** Below `paths` (Redocly's `Paths` visitor context). */
export const underPaths = (node: Place): boolean => node.kind === "oas:Paths" || node.parent("oas:Paths") !== undefined

const WEBHOOKS: ReadonlySet<Segment | undefined> = new Set(["webhooks", "x-webhooks"])

/** Below `webhooks` (3.1+) or Redocly's 3.0 `x-webhooks` (Redocly's `WebhooksMap` visitor context). */
export const underWebhooks = (node: Place): boolean => {
  for (let current: Place | undefined = node; current !== undefined; current = current.parent())
    if (WEBHOOKS.has(current.path[0])) return true
  return false
}

/** The `$ref` site a node was reached through: its parent holds a `$ref` and the node is not written below it. */
export const referencedFrom = (node: Place): Place | undefined => {
  const parent = node.parent()
  if (parent === undefined || getString(parent.value, "$ref") === undefined) return undefined
  return isPathPrefix(parent.path, node.path) ? undefined : parent
}

/** Redocly's `rawLocation`: the referencing site of a node reached through `$ref`, else the node. */
export const rawPlace = (node: Place): Place => referencedFrom(node) ?? node

/** Redocly's `key`: the key at the referencing site (a path item `$ref`'d from `paths` has its path as key). */
export const siteKey = (node: Place): Segment | undefined => rawPlace(node).key

/** The operations of Spectral's `#OperationObject`: the eight methods of the path items of `paths`. */
const SPECTRAL_METHODS: ReadonlySet<string> = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
])

/** An operation of Spectral's `#OperationObject` (a method of a path item of `paths`, through `$ref`s). */
export const isPathsOperation = (node: Place): boolean => {
  if (!SPECTRAL_METHODS.has(String(node.key))) return false
  const item = node.parent()
  return item?.kind === "oas:PathItem" && rawPlace(item).parent()?.kind === "oas:Paths"
}
