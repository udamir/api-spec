// Spectral's resolved tree: api-ref-bundler's cut-mode dereference of the bundle (design 02 §2.5). Hoisted
// definitions are removed again, so the tree equals the one Spectral resolves from the original files.

import { getProp, isObject, type JsonPath, objectFromEntries, setOwn } from "@api-spec/lint-core"
import {
  buildReferenceGraphSync,
  type CycleInfo,
  type DereferenceOptions,
  dereferenceSync,
  type ReferenceGraph,
} from "api-ref-bundler"
import { type BundleState, GRAPH_OPTIONS } from "./bundle.ts"
import type { Bundle } from "./types.ts"
import { existingDepth } from "./walk.ts"

export interface Resolution {
  /** The reference graph over the bundle (node identity → site), `null` without references. */
  readonly graph: ReferenceGraph | null
  readonly resolved: unknown
  /** Reference nodes kept as written because they lie on a cycle: the origin mapping does not follow them. */
  readonly cut: WeakSet<object>
}

/** A resolution with a reference graph: the document has references. */
export type GraphResolution = Resolution & { readonly graph: ReferenceGraph }

export const hasGraph = (resolution: Resolution): resolution is GraphResolution => resolution.graph !== null

type Writable = Record<string, unknown>

const copyOf = (value: object): Writable => objectFromEntries(Object.entries(value))

/** Removes `path` from `root` (a copy), copying the containers on the way instead of changing shared objects. */
const removePath = (root: Writable, path: JsonPath, copies: WeakMap<object, Writable>): void => {
  let node = root
  for (let i = 0; i < path.length - 1; i++) {
    const key = String(path[i])
    const child = getProp(node, key)
    /* v8 ignore next -- the containers of hoisted definitions are objects of the bundle */
    if (!isObject(child)) return
    let copy = copies.get(child)
    if (copy === undefined) {
      copy = copyOf(child)
      copies.set(copy, copy)
      setOwn<unknown>(node, key, copy)
    }
    node = copy
  }
  Reflect.deleteProperty(node, String(path.at(-1)))
}

/** The resolved tree without what the bundle added: the first segment of each hoisted path the entry lacks. */
const withoutHoisted = (resolved: unknown, hoisted: readonly JsonPath[], entryData: unknown): unknown => {
  if (hoisted.length === 0 || !isObject(resolved)) return resolved
  const root = copyOf(resolved)
  const copies = new WeakMap<object, Writable>([[root, root]])
  for (const path of hoisted) removePath(root, path.slice(0, existingDepth(entryData, path) + 1), copies)
  return root
}

export const resolveBundle = (bundle: Bundle, state: BundleState): Resolution => {
  const data = bundle.document.data
  const cut = new WeakSet<object>()
  const onCycle = (_ref: string, _context: unknown, info: CycleInfo): void => {
    /* v8 ignore next -- only `$ref` sites, which have a node, form cycles */
    if (info.site.node !== null) cut.add(info.site.node)
  }
  const options: DereferenceOptions = { ...GRAPH_OPTIONS, hooks: { onCycle } }
  const { bundler, originMap } = state
  if (bundler === null) return { graph: null, resolved: data, cut }
  if (originMap === null) return { graph: bundler.graph, resolved: bundler.dereference(options), cut }
  const documents = new Map([[state.entryId, data]])
  const graph = buildReferenceGraphSync(state.entryId, documents, { literals: false })
  const resolved = dereferenceSync(state.entryId, documents, options)
  return { graph, resolved: withoutHoisted(resolved, originMap.hoisted, bundle.entry.data), cut }
}
