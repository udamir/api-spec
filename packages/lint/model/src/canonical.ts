// The canonical property dispatcher: value properties (properties.ts) and positional ones (path, method, direction,
// streaming). A reference node answers positional properties itself and value properties from its target unless
// the reference object writes them.

import { getProp, getString } from "@aspec/lint-core"
import type { Node } from "./node.ts"
import { asciiLower } from "./naming.ts"
import { GETTERS, type PropertyContext } from "./properties.ts"

type Getter = (node: Node) => unknown

/** The URL path of a path item: its key under `paths` (or a callback), also when reached through a reference. */
const sitePath = (pathItem: Node): string | undefined => {
  const site = pathItem.parentNode !== null && pathItem.parentNode.target === pathItem ? pathItem.parentNode : pathItem
  return site.rule.pathKey && typeof site.key === "string" ? site.key : undefined
}

const path: Getter = (node) => {
  if (node.kind === "oas:PathItem") return sitePath(node)
  if (node.kind === "proto:Method") return getString(getProp(node.value, "http"), "path")
  // an operation is always a member of a path item
  return node.kind === "oas:Operation" && node.parentNode !== null ? sitePath(node.parentNode) : undefined
}

const method: Getter = (node) => {
  if (node.kind === "oas:Operation") return asciiLower(String(node.key))
  if (node.kind !== "proto:Method") return undefined
  const verb = getString(getProp(node.value, "http"), "method")
  return verb === undefined ? undefined : asciiLower(verb)
}

const ASYNC_DIRECTIONS: Readonly<Record<string, string>> = { request: "receive", response: "send" }

const direction: Getter = (node) => {
  if (node.scope === null) return undefined
  return node.family === "asyncapi" ? ASYNC_DIRECTIONS[node.scope] : node.scope
}

const STREAMING = ["none", "client", "server", "bidi"]

const streaming: Getter = (node) => {
  if (node.kind === "proto:Request" || node.kind === "proto:Response") return getProp(node.value, "stream") === true
  if (node.kind !== "proto:Method") return undefined
  const client = getProp(getProp(node.value, "request"), "stream") === true ? 1 : 0
  const server = getProp(getProp(node.value, "response"), "stream") === true ? 2 : 0
  return STREAMING[client + server]
}

const POSITIONAL: ReadonlyMap<string, Getter> = new Map<string, Getter>([
  ["path", path],
  ["method", method],
  ["direction", direction],
  ["streaming", streaming],
])

const POSITIONAL_NAMES: ReadonlySet<string> = new Set(["key", "none", "value"])

/** True when a value property of `node` is decided by its position, not by the referenced definition. */
const ownOnly = (node: Node, property: string): boolean =>
  (property === "name" && POSITIONAL_NAMES.has(node.rule.name)) ||
  (property === "required" && node.rule.required === "parentList")

/** The canonical property `property` of `node`, `undefined` when its format or kind does not have it. */
export const canonicalProperty = (ctx: PropertyContext, node: Node, property: string): unknown => {
  const positional = POSITIONAL.get(property)
  if (positional !== undefined) return positional(node)
  const getter = GETTERS.get(property)
  if (getter === undefined) return undefined
  const own = getter(ctx, node)
  if (node.target === null || ownOnly(node, property) || (own !== undefined && own !== false)) return own
  return node.target.get(property)
}
