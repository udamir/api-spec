// Crawl order for rules that check each value once: "is this the first node of its value among these kinds" from the
// memo chain and crawl ordinals (no per-rule set of checked values), and the nodes of several kinds in crawl order.

import type { ModelNode } from "@api-spec/lint-core"
import type { Model } from "./model.ts"
import { Node } from "./node.ts"

const ofKinds = (node: Node, kinds: ReadonlySet<string>): boolean => {
  if (kinds.has(node.kind)) return true
  for (const label of node.canonical) if (kinds.has(label)) return true
  return false
}

/**
 * True when no node of the same value with one of `kinds` (format or canonical) was crawled before `node`: the node
 * is the first a crawl over those kinds meets for its value. Undefined for a node this package did not build.
 */
export const firstOfKinds = (node: ModelNode, kinds: ReadonlySet<string>): boolean | undefined => {
  if (!(node instanceof Node)) return undefined
  for (let other = node.first; other !== null; other = other.next)
    if (other.ordinal < node.ordinal && ofKinds(other, kinds)) return false
  return true
}

/* v8 ignore next -- a model's nodes are this package's nodes */
const ordinalOf = (node: ModelNode): number => (node instanceof Node ? node.ordinal : 0)

/** The nodes of `kinds` (format or canonical) in crawl order, each once (a node of two listed kinds is one node). */
export const nodesOfKinds = (model: Model, kinds: ReadonlySet<string>): readonly ModelNode[] => {
  const [only] = kinds
  if (kinds.size === 1 && only !== undefined) return model.nodes(only)
  const nodes = new Set<ModelNode>()
  for (const kind of kinds) for (const node of model.nodes(kind)) nodes.add(node)
  return [...nodes].sort((a, b) => ordinalOf(a) - ordinalOf(b))
}
