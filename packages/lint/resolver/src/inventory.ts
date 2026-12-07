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
  type ReferenceGraphNode,
  type ReferenceGraphView,
} from "@api-spec/lint-core"
import { bundleState, type BundleState } from "./bundle.ts"
import { type OriginContext, resolvedOrigin, resolvedPlaceKey, unresolvedOrigin } from "./origin.ts"
import { externalRefs, graphNodes, rootNode } from "./ref-graph.ts"
import { entryDereference, type EntryDereference, untouchedDereference } from "./ref-map.ts"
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

/** json-ref-resolver's graph: the node list and, for the entry's node, the references it replaced. */
const graphView = (inventory: Inventory, context: OriginContext): ReferenceGraphView => {
  const bundle = inventory.bundle
  let order: string[] | undefined
  let nodes: Record<string, ReferenceGraphNode> | undefined
  const overallOrder = (): string[] => [...(order ??= graphNodes(context.state, bundle.entry.source))]
  const graphNodesOf = (): Record<string, ReferenceGraphNode> => {
    const out: Record<string, ReferenceGraphNode> = {}
    for (const name of overallOrder()) out[name] = { refMap: {} }
    out[rootNode(bundle.entry.source)] = { refMap: inventory.entryDereference.refMap }
    return out
  }
  return {
    overallOrder,
    get nodes() {
      return (nodes ??= graphNodesOf())
    },
  }
}

const inventoryView = (inventory: Inventory, context: OriginContext, formats: Formats): InventoryView => {
  const { bundle } = inventory
  const document = documentView(bundle.document, { formats })
  let referenced: Record<string, DocumentView> | undefined
  const graph = isObjectLike(bundle.document.data) ? graphView(inventory, context) : null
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

/** The `$ref` objects the reference graph of a bundle of one file found, where they are written. */
const graphSites = (state: BundleState): { readonly location: readonly string[]; readonly ref: string }[] => {
  const out: { location: readonly string[]; ref: string }[] = []
  // without a reference graph there is no `$ref`; in a bundle of one file every `$ref` object is a site of the entry
  /* v8 ignore next 2 */
  for (const site of state.bundler?.graph.sites ?? [])
    if (site.kind === "ref" && site.node !== null && site.owner === null)
      out.push({ location: site.tokens, ref: site.ref })
  return out
}

/** The inventory of a bundle; the resolved tree is built the first time it is read. */
export const createInventory = (bundle: Bundle): Inventory => {
  const state = bundleState(bundle)
  const data = bundle.document.data
  const context: OriginContext = { entry: bundle.entry, data, state }
  let resolution: Resolution | undefined
  let dereference: EntryDereference | undefined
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
    dereferences: state.bundler !== null,
    referenceSites: () => (state.originMap === null ? graphSites(state) : undefined),
    get entryDereference() {
      dereference ??= state.ignoresReferences
        ? untouchedDereference(bundle.entry.data)
        : entryDereference(bundle.entry.data, externalRefs(state, bundle.entry.source))
      return dereference
    },
    origin: (path: JsonPath, resolved: boolean): InventoryOrigin | null => {
      const current = resolved ? resolve() : undefined
      return current !== undefined && hasGraph(current)
        ? resolvedOrigin(context, current, path)
        : unresolvedOrigin(context, path)
    },
    placeKey: (path: JsonPath): string | undefined => {
      const current = resolve()
      return hasGraph(current) ? resolvedPlaceKey(context, current, path) : undefined
    },
    view: (formats?: Formats) => inventoryView(inventory, context, formats),
  }
  return inventory
}
