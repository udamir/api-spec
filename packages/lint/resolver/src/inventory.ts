// The inventory of one bundle: the unresolved tree, Spectral's resolved tree on demand (design P3), the origin
// mapping, and Spectral's `IDocumentInventory` facade for rule functions.

import {
  isObjectLike,
  type AssociatedItem,
  type DocumentView,
  type Format,
  type InventoryView,
  type JsonPath,
  type ParsedDocument,
} from "@fast-lint/core"
import { bundleState } from "./bundle.ts"
import { type OriginContext, resolvedOrigin, unresolvedOrigin } from "./origin.ts"
import { graphNodes } from "./ref-graph.ts"
import { hasGraph, type Resolution, resolveBundle } from "./resolve.ts"
import type { Bundle, Inventory, InventoryOrigin } from "./types.ts"
import { documentView } from "./views.ts"

type Formats = ReadonlySet<Format> | null | undefined

const referencedViews = (bundle: Bundle): Record<string, DocumentView> => {
  const out: Record<string, DocumentView> = {}
  for (const document of bundle.sources.values())
    if (document !== bundle.entry && document.source !== null) out[document.source] = documentView(document)
  return out
}

const inventoryView = (inventory: Inventory, context: OriginContext, formats: Formats): InventoryView => {
  const { bundle } = inventory
  const document = documentView(bundle.document, { formats })
  let nodes: string[] | undefined
  let referenced: Record<string, DocumentView> | undefined
  const graph = isObjectLike(bundle.document.data)
    ? { overallOrder: (): string[] => [...(nodes ??= graphNodes(context.state, bundle.entry.source))] }
    : null
  const viewOf = (origin: ParsedDocument, path: JsonPath): DocumentView =>
    documentView(origin, origin === bundle.entry ? { formats, path } : { path })
  return {
    document,
    get resolved() {
      return inventory.resolved
    },
    unresolved: inventory.unresolved,
    ...(formats === undefined ? {} : { formats }),
    graph,
    get referencedDocuments() {
      referenced ??= referencedViews(bundle)
      return referenced
    },
    findAssociatedItemForPath: (path: JsonPath, resolved: boolean): AssociatedItem | null => {
      const origin = inventory.origin(path, resolved)
      if (origin === null) return null
      return {
        document: viewOf(origin.document, origin.path),
        path: origin.path,
        missingPropertyPath: [...origin.path, ...origin.missing],
      }
    },
  }
}

/** The inventory of a bundle; the resolved tree is built the first time it is read. */
export const createInventory = (bundle: Bundle): Inventory => {
  const state = bundleState(bundle)
  const data = bundle.document.data
  const context: OriginContext = { entry: bundle.entry, data, state }
  let resolution: Resolution | undefined
  const resolve = (): Resolution => (resolution ??= resolveBundle(bundle, state))
  const inventory: Inventory = {
    bundle,
    unresolved: data,
    get resolved() {
      return resolve().resolved
    },
    get isResolved() {
      return resolution !== undefined || state.bundler === null
    },
    origin: (path: JsonPath, resolved: boolean): InventoryOrigin | null => {
      const current = resolved ? resolve() : undefined
      return current !== undefined && hasGraph(current)
        ? resolvedOrigin(context, current, path)
        : unresolvedOrigin(context, path)
    },
    view: (formats?: Formats) => inventoryView(inventory, context, formats),
  }
  return inventory
}
