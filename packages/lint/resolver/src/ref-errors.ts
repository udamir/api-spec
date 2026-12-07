// `invalid-ref` diagnostics from the reference graph, with json-ref-resolver's wording and Spectral's dedupe by
// message (`formatResolverErrors`).

import {
  EMPTY_RANGE,
  fromPointer,
  getProp,
  itemAt,
  type JsonPath,
  type LintResult,
  type ParsedDocument,
  type UnresolvedReference,
} from "@api-spec/lint-core"
import { type RefErrorDetail, type RefErrorType, type ReferenceGraph, type Site } from "api-ref-bundler"
import { existingDepth, isRef } from "./walk.ts"

/** Path of the `$ref` member of a site in the document it is written in. */
export const sitePath = (site: Site): string[] => [...(site.owner?.tokens ?? []), ...site.tokens]

/** json-ref-resolver does not crawl the members of a `$ref` node, so references among them do not exist for it. */
export const isHidden = (site: Site, documents: ReadonlyMap<string, ParsedDocument>): boolean => {
  let node = documents.get(site.document)?.data
  const path = sitePath(site)
  for (let i = 0; i < path.length; i++) {
    if (isRef(node)) return true
    node = getProp(node, itemAt(path, i))
  }
  return false
}

/** The fragment of a reference that has one (every reference a pointer error is reported for). */
const fragmentOf = (ref: string): string => ref.slice(ref.indexOf("#"))

export const causeMessage = (cause: unknown): string => String(cause).replace(/^Error\s*:\s*/, "")

type ReportedType = Exclude<RefErrorType, "cycle-without-content">
type MessageOf = (site: Site, error: RefErrorDetail) => string

const missing: MessageOf = (site, error) =>
  site.ref.startsWith("#")
    ? `'${fragmentOf(site.ref)}' does not exist`
    : `'${fragmentOf(site.ref)}' does not exist @ '${error.document}'`

// a local pointer through a reference whose document failed to load is a missing pointer for json-ref-resolver
const loadFailed: MessageOf = (site, error) =>
  site.ref.startsWith("#") ? missing(site, error) : causeMessage(error.cause)

const MESSAGES: Readonly<Record<ReportedType, MessageOf>> = {
  error: loadFailed,
  // reserved by api-ref-bundler, never produced by 1.1.0
  "not-allowed": loadFailed,
  // json-ref-resolver rejects only a fragment without a leading `/`; a bad escape is a missing pointer
  "invalid-pointer": (site, error) =>
    fragmentOf(site.ref).startsWith("#/") ? missing(site, error) : `'${fragmentOf(site.ref)}' JSON pointer is invalid`,
  missing,
}

interface Failure {
  readonly site: Site
  readonly error: RefErrorDetail
  readonly type: ReportedType
}

/** A local pointer through a reference that failed to load still resolves when the raw member exists. */
const resolvesRaw = (site: Site, error: RefErrorDetail, documents: ReadonlyMap<string, ParsedDocument>): boolean => {
  if (error.type !== "error" || !site.ref.startsWith("#")) return false
  const tokens = fromPointer(site.ref)
  return existingDepth(documents.get(site.document)?.data, tokens) === tokens.length
}

/** A local target json-ref-resolver does not find among the members as written. */
const missesRaw = (site: Site, documents: ReadonlyMap<string, ParsedDocument>): boolean => {
  if (!site.ref.startsWith("#/")) return false
  const tokens = fromPointer(site.ref)
  return existingDepth(documents.get(site.document)?.data, tokens) < tokens.length
}

const failures = (graph: ReferenceGraph, documents: ReadonlyMap<string, ParsedDocument>): Failure[] => {
  const out: Failure[] = []
  for (const site of graph.sites) {
    const error = site.error
    if (site.kind !== "ref" || error === undefined || isHidden(site, documents)) continue
    if (resolvesRaw(site, error, documents)) continue
    // json-ref-resolver knows `$ref` members only, and leaves a pure `$ref` loop as written without an error; a
    // loop api-ref-bundler finds by following a `$ref` on the way to the target (`$ref: '#/'` at the root, read as
    // the member '') is a missing target for json-ref-resolver, which reads the members as written
    const type = error.type
    if (type !== "cycle-without-content") out.push({ site, error, type })
    else if (missesRaw(site, documents)) out.push({ site, error, type: "missing" })
  }
  // a document that cannot be loaded is reported at the external reference, before local references through it
  return out.sort(
    (a, b) => Number(a.site.ref.startsWith("#")) - Number(b.site.ref.startsWith("#")) || a.site.index - b.site.index,
  )
}

const diagnostic = (path: JsonPath, message: string, document: ParsedDocument): LintResult => {
  const range = document.locate(path, true)?.range ?? EMPTY_RANGE
  const source = document.source
  return {
    code: "invalid-ref",
    message,
    path,
    severity: 0,
    ...(source === null ? {} : { source }),
    range,
  }
}

interface FailedSite {
  readonly site: Site
  readonly message: string
  readonly document: ParsedDocument
}

/** Every failing reference with json-ref-resolver's message, at its site, in Spectral's report order. */
const failedSites = (
  graph: ReferenceGraph,
  documents: ReadonlyMap<string, ParsedDocument>,
  loadErrors: ReadonlyMap<string, string>,
): FailedSite[] => {
  const out: FailedSite[] = []
  for (const { site, error, type } of failures(graph, documents)) {
    // json-ref-resolver reads the file of an external reference before it parses the pointer
    const failedLoad = type === "invalid-pointer" ? loadErrors.get(error.document) : undefined
    const document = documents.get(site.document)
    // a site lies in a document that was read
    /* v8 ignore next */
    if (document === undefined) continue
    out.push({ site, message: failedLoad ?? MESSAGES[type](site, error), document })
  }
  return out
}

/** The reference diagnostics of a graph: Spectral's (one per distinct message) and one per site (design 13 F7). */
export interface ReferenceFailures {
  readonly errors: LintResult[]
  readonly unresolved: UnresolvedReference[]
}

/**
 * `errors`: one diagnostic per distinct message, at the `$ref` member of the first site that has it (Spectral's
 * dedupe); `unresolved`: every failing site, at the object holding the `$ref`, with the same message.
 */
export const referenceFailures = (
  graph: ReferenceGraph,
  documents: ReadonlyMap<string, ParsedDocument>,
  loadErrors: ReadonlyMap<string, string> = new Map(),
): ReferenceFailures => {
  const seen = new Set<string>()
  const errors: LintResult[] = []
  const unresolved: UnresolvedReference[] = []
  for (const { site, message, document } of failedSites(graph, documents, loadErrors)) {
    const path = sitePath(site)
    unresolved.push({ source: document.source, path, ref: site.ref, message })
    if (seen.has(message)) continue
    seen.add(message)
    errors.push(diagnostic([...path, "$ref"], message, document))
  }
  return { errors, unresolved }
}
