// Maps a node's host (its model) to the model's store, so helpers can navigate from any node.

import type { ModelNode } from "@api-spec/lint-core"
import { Node, type NodeHost } from "./node.ts"
import type { ModelStore } from "./store.ts"

const STORES = new WeakMap<NodeHost, ModelStore>()

export const registerStore = (host: NodeHost, store: ModelStore): void => {
  STORES.set(host, store)
}

/** The node and its model store, when `node` was built by this package. */
export const internals = (node: ModelNode): { node: Node; store: ModelStore } | undefined => {
  if (!(node instanceof Node)) return undefined
  const store = STORES.get(node.host)
  return store === undefined ? undefined : { node, store }
}
