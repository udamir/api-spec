// Bundling (design 02 §2.3, P11): one document per API unit, every reference local, with a source map back to the
// files. One reference graph serves the bundle, the reference diagnostics and, for a single file, the dereference.

import {
  codePointCompare,
  getPath,
  isObject,
  isObjectLike,
  AspecLintError,
  type JsonPath,
  type LintResult,
  type ParsedDocument,
  type UnresolvedReference,
} from "@api-spec/lint-core"
import { type Bundler, type BundlerOptions, createBundler, type ReferenceGraph } from "api-ref-bundler"
import { createLoader, type Loader } from "./loader.ts"
import { childOf } from "./paths.ts"
import { type AccessPolicy, createPolicy } from "./policy.ts"
import { causeMessage, referenceFailures } from "./ref-errors.ts"
import { OriginMap } from "./source-map.ts"
import type { Bundle, BundleOptions, Origin } from "./types.ts"
import { writtenRefIn } from "./written.ts"

/** Spectral's resolver semantics: json-ref-resolver cycle cuts, `$ref` resolved everywhere, siblings ignored. */
export const GRAPH_OPTIONS: BundlerOptions = {
  cycles: "cut",
  literals: false,
  siblingStrategy: "ignore",
  failedTargets: "raw",
  parallelCrawl: true,
}

/** What the inventory needs besides the public bundle. */
export interface BundleState {
  readonly entryId: string
  /** The reference graph over the original files, when the entry has references. */
  readonly bundler: Bundler | null
  /** The bundle source map, when content of other files was merged. */
  readonly originMap: OriginMap | null
  readonly documents: ReadonlyMap<string, ParsedDocument>
  /** `BundleOptions.references`: with `"ignore"`, `$ref` members are plain data. */
  readonly ignoresReferences: boolean
}

const STATES = new WeakMap<Bundle, BundleState>()

export const bundleState = (bundle: Bundle): BundleState => {
  const state = STATES.get(bundle)
  if (state === undefined) throw new AspecLintError("internal", "The bundle was not created by bundle()")
  return state
}

interface Parts {
  readonly entry: ParsedDocument
  readonly entryId: string
  readonly documents: ReadonlyMap<string, ParsedDocument>
  readonly missing: readonly string[]
  readonly errors: readonly LintResult[]
  readonly unresolved: readonly UnresolvedReference[]
  readonly bundler: Bundler | null
  readonly ignoresReferences: boolean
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

const register = (bundle: Bundle, state: BundleState): Bundle => {
  STATES.set(bundle, state)
  return bundle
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
    isEntryOrigin: () => true,
    writtenRef: (path) => writtenRefIn(entry, path),
  }
  return register(bundle, {
    entryId: parts.entryId,
    bundler: parts.bundler,
    originMap: null,
    documents: parts.documents,
    ignoresReferences: parts.ignoresReferences,
  })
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
    isEntryOrigin: (path) => map.inEntry(path),
    writtenRef: (path) => {
      const written = map.written(path)
      return writtenRefIn(documents.get(written.document), written.path)
    },
  }
  return register(bundle, { entryId, bundler, originMap: map, documents, ignoresReferences: false })
}

/**
 * json-ref-resolver reads the file of an external reference before it parses the pointer; api-ref-bundler rejects the
 * pointer first. The files of external references with an invalid pointer are read here: file → why it failed.
 */
const pointerFileErrors = async (graph: ReferenceGraph, loader: Loader): Promise<ReadonlyMap<string, string>> => {
  const files = new Set<string>()
  for (const { error, document } of graph.sites)
    if (error?.type === "invalid-pointer" && error.document !== document && !loader.documents.has(error.document))
      files.add(error.document)
  const failed = await Promise.all(
    [...files].map(async (file) => {
      try {
        await loader.resolver(file)
        return []
      } catch (error) {
        return [[file, causeMessage(error)] as const]
      }
    }),
  )
  return new Map(failed.flat())
}

/**
 * Bundles an entry document with every document it references. References that cannot be read (missing, outside
 * `root`, remote host not allowed) are kept as written and reported as `invalid-ref` diagnostics. With
 * `references: "ignore"` the entry is its own bundle and nothing is read or dereferenced.
 */
export const bundle = async (entry: ParsedDocument, options: BundleOptions): Promise<Bundle> => {
  const policy = createPolicy(entry.source, options)
  const entryId = entryIdOf(entry, policy)
  const data = entry.data
  const ignoresReferences = options.references === "ignore"
  const single = { entry, entryId, missing: [], errors: [], unresolved: [], bundler: null, ignoresReferences }
  if (ignoresReferences || !entry.index.hasRefs || !isObjectLike(data))
    return ownBundle({ ...single, documents: new Map([[entryId, entry]]) })
  const loader = createLoader({ entryId, entry, entryData: data, options, policy })
  const bundler = await createBundler(entryId, loader.resolver, GRAPH_OPTIONS)
  const loadErrors = await pointerFileErrors(bundler.graph, loader)
  const documents = ordered(loader.documents, entryId, entry)
  const failures = referenceFailures(bundler.graph, documents, loadErrors)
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
