// The function context's views in compat mode: Spectral's `IDocument` and `IDocumentInventory` of the entry document,
// whose unresolved tree is the entry as written and whose resolved tree is the dereferenced bundle.

import type { AssociatedItem, DocumentView, Format, InventoryView, JsonPath } from "@api-spec/lint-core"
import type { Inventory } from "@api-spec/lint-resolver"
import { closestPath } from "./print.ts"

export interface ViewInput {
  readonly inventory: Inventory
  readonly document: DocumentView
  readonly formats: ReadonlySet<Format> | null
  /** The tree resolved rules run on. */
  readonly resolvedTree: () => unknown
  /** False when the document is never dereferenced (ProtoAPI): resolved items map like unresolved ones. */
  readonly dereferenced: boolean
}

/** Spectral's `findAssociatedItemForPath(path, false)`: the closest node of the entry. */
const unresolvedItem = (document: DocumentView, path: JsonPath): AssociatedItem => ({
  document,
  path: closestPath(document.data, path),
  missingPropertyPath: path,
})

export const compatInventory = (input: ViewInput): InventoryView => {
  const { document, formats, resolvedTree, dereferenced } = input
  const view = input.inventory.view(formats)
  return {
    document,
    get resolved() {
      return resolvedTree()
    },
    unresolved: document.data,
    formats,
    graph: view.graph,
    get referencedDocuments() {
      return view.referencedDocuments
    },
    findAssociatedItemForPath: (path, resolved) =>
      resolved && dereferenced ? view.findAssociatedItemForPath(path, true) : unresolvedItem(document, path),
  }
}
