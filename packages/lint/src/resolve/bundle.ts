// Bundling: one document per API unit, every reference local, with a source map back to the files. One reference
// graph serves the bundle, the reference errors and, for a single file, the `$ref` sites the engine reads.

import {
  codePointCompare,
  getPath,
  isObject,
  isObjectLike,
  type JsonPath,
  type LintResult,
  type ParsedDocument,
  type UnresolvedReference,
} from "../core/index.ts"
import { type Bundler, type BundlerOptions, createBundler, type ReferenceGraph } from "api-ref-bundler"
import { createLoader } from "./loader.ts"
import { childOf } from "./paths.ts"
import { type AccessPolicy, createPolicy } from "./policy.ts"
import { referenceFailures } from "./ref-errors.ts"
import { OriginMap } from "./source-map.ts"
import type { Bundle, BundleOptions, Origin, ReferenceSite } from "./types.ts"
import { writtenRefIn } from "./written.ts"

/** How references are read: a cycle is cut where it closes, `$ref` is a reference everywhere, its siblings ignored. */
export const GRAPH_OPTIONS: BundlerOptions = {
  cycles: "cut",
  literals: false,
  siblingStrategy: "ignore",
  failedTargets: "raw",
  parallelCrawl: true,
}

interface Parts {
  readonly entry: ParsedDocument
  readonly entryId: string
  readonly documents: ReadonlyMap<string, ParsedDocument>
  readonly missing: readonly string[]
  readonly errors: readonly LintResult[]
  readonly unresolved: readonly UnresolvedReference[]
  readonly bundler: Bundler | null
}

const ENTRY_NAME = "<entry>"

const entryIdOf = (entry: ParsedDocument, policy: AccessPolicy): string =>
  entry.source ?? (policy.root === null ? `/${ENTRY_NAME}` : childOf(policy.root, ENTRY_NAME))

/** The entry first, then the other documents by id. */
const ordered = (
  documents: Map<string, ParsedDocument>,
  entryId: string,
  entry: ParsedDocument,
): Map<string, ParsedDocument> => {
  const others = [...documents].filter(([id]) => id !== entryId).sort(([a], [b]) => codePointCompare(a, b))
  return new Map([[entryId, entry], ...others])
}

/** The entry with more diagnostics; methods stay bound to the entry. */
const withDiagnostics = (entry: ParsedDocument, diagnostics: readonly LintResult[]): ParsedDocument => {
  const keyOrder = entry.keyOrder?.bind(entry)
  const locateKey = entry.locateKey?.bind(entry)
  return {
    source: entry.source,
    data: entry.data,
    diagnostics,
    index: entry.index,
    locate: (path, closest) => entry.locate(path, closest),
    ...(locateKey === undefined ? {} : { locateKey }),
    ...(keyOrder === undefined ? {} : { keyOrder }),
    ...(entry.directives === undefined ? {} : { directives: entry.directives }),
  }
}

const allDiagnostics = (parts: Parts): LintResult[] => {
  const out: LintResult[] = []
  for (const document of parts.documents.values()) for (const diagnostic of document.diagnostics) out.push(diagnostic)
  for (const error of parts.errors) out.push(error)
  return out
}

const hasExternalTargets = (graph: ReferenceGraph, entryId: string): boolean =>
  graph.sites.some((site) => site.target !== undefined && site.target.document !== entryId)

/** The `$ref` objects the reference graph found in the entry, where they are written. */
const entrySites = (graph: ReferenceGraph | undefined): ReferenceSite[] => {
  const out: ReferenceSite[] = []
  for (const site of graph?.sites ?? [])
    // the sites of a bundle of one file are its `$ref` objects (only a target in another file walks that file)
    /* v8 ignore next */
    if (site.kind === "ref" && site.node !== null && site.owner === null)
      out.push({ location: site.tokens, ref: site.ref })
  return out
}

/** A document without content from other files is its own bundle: no copy, only the diagnostics are added. */
const ownBundle = (parts: Parts): Bundle => {
  const { entry } = parts
  const diagnostics = allDiagnostics(parts)
  const document = diagnostics.length === entry.diagnostics.length ? entry : withDiagnostics(entry, diagnostics)
  const origin = (path: JsonPath): Origin => ({ source: entry.source, path })
  const bundle: Bundle = {
    entry,
    document,
    bundled: false,
    sources: parts.documents,
    missing: parts.missing,
    referenceErrors: parts.errors,
    unresolved: parts.unresolved,
    origin,
    hasReferences: parts.bundler !== null,
    referenceSites: () => entrySites(parts.bundler?.graph),
    writtenRef: (path) => writtenRefIn(entry, path),
  }
  return bundle
}

const keyOrderOf =
  (data: unknown, map: OriginMap, documents: ReadonlyMap<string, ParsedDocument>) =>
  (path: JsonPath): readonly string[] | undefined => {
    const origin = map.content(path)
    const order = documents.get(origin.document)?.keyOrder?.(origin.path)
    const node = getPath(data, path)
    if (order === undefined || !isObject(node)) return order
    const keys = Object.keys(node)
    if (keys.length === order.length) return order
    const known = new Set(order)
    return [...order, ...keys.filter((key) => !known.has(key))]
  }

const mergedDocument = (parts: Parts, data: unknown, map: OriginMap): ParsedDocument => {
  const { entry, documents } = parts
  return {
    source: entry.source,
    data,
    diagnostics: allDiagnostics(parts),
    index: { hasRefs: true },
    locate: (path, closest) => {
      const origin = map.written(path)
      return documents.get(origin.document)?.locate(origin.path, closest)
    },
    locateKey: (path, closest) => {
      const origin = map.written(path)
      return documents.get(origin.document)?.locateKey?.(origin.path, closest)
    },
    keyOrder: keyOrderOf(data, map, documents),
    ...(entry.directives === undefined ? {} : { directives: entry.directives }),
  }
}

const mergedBundle = (parts: Parts, bundler: Bundler): Bundle => {
  const { entry, documents, entryId } = parts
  const map = new OriginMap(entryId, bundler.sourceMap, documents)
  const data: unknown = bundler.bundle({ siblingStrategy: "merge" })
  const origin = (path: JsonPath): Origin => {
    const written = map.written(path)
    return { source: documents.get(written.document)?.source ?? null, path: written.path }
  }
  const bundle: Bundle = {
    entry,
    document: mergedDocument(parts, data, map),
    bundled: true,
    sources: documents,
    missing: parts.missing,
    referenceErrors: parts.errors,
    unresolved: parts.unresolved,
    origin,
    hasReferences: true,
    referenceSites: () => undefined,
    writtenRef: (path) => {
      const written = map.written(path)
      return writtenRefIn(documents.get(written.document), written.path)
    },
  }
  return bundle
}

/**
 * Bundles an entry document with every document it references. References that cannot be read (missing, outside
 * `root`, remote host not allowed) are kept as written and reported as `unresolved-reference` results. With
 * `references: "ignore"` the entry is its own bundle and nothing is read or dereferenced.
 */
export const bundle = async (entry: ParsedDocument, options: BundleOptions): Promise<Bundle> => {
  const policy = createPolicy(entry.source, options)
  const entryId = entryIdOf(entry, policy)
  const data = entry.data
  const single = { entry, entryId, missing: [], errors: [], unresolved: [], bundler: null }
  if (options.references === "ignore" || !entry.index.hasRefs || !isObjectLike(data))
    return ownBundle({ ...single, documents: new Map([[entryId, entry]]) })
  const loader = createLoader({ entryId, entry, entryData: data, options, policy })
  const bundler = await createBundler(entryId, loader.resolver, GRAPH_OPTIONS)
  const documents = ordered(loader.documents, entryId, entry)
  const failures = referenceFailures(bundler.graph, documents)
  const parts: Parts = {
    ...single,
    documents,
    missing: [...loader.missing].sort(codePointCompare),
    errors: failures.errors,
    unresolved: failures.unresolved,
    bundler,
  }
  return hasExternalTargets(bundler.graph, entryId) ? mergedBundle(parts, bundler) : ownBundle(parts)
}
