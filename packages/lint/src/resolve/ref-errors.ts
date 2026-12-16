// Reference errors: every `$ref` of the reference graph that does not resolve becomes one `unresolved-reference`
// result at the `$ref` member of its site, in the file the site is written in, with a message that says why:
//
// - unreadable: the referenced file could not be read or parsed (the reader's own reason), or holds no object;
// - missing: the file was read, but the pointer names nothing in it;
// - denied: the access policy refuses the file or URL (outside the root, a host not allowed, another scheme);
// - circular: the reference leads back to itself through references only, without a value on the way;
// - invalid pointer: the fragment is no JSON Pointer.

import {
  codePointCompare,
  compareRanges,
  EMPTY_RANGE,
  type JsonPath,
  toPointer,
  type LintResult,
  type ParsedDocument,
  type UnresolvedReference,
} from "../core/index.ts"
import type { RefErrorDetail, ReferenceGraph, Site } from "api-ref-bundler"

/** The code of reference errors. */
export const REFERENCE_CODE = "unresolved-reference"

/** The text of an error a reader or the access policy threw. */
export const causeMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : typeof cause === "string" ? cause : String(cause)

/** Why a reference does not resolve, in a sentence that follows `Reference "…" `. */
const reasonOf = (detail: RefErrorDetail): string => {
  switch (detail.type) {
    case "missing":
      return detail.tokens.length === 0
        ? `cannot be resolved: "${detail.document}" does not exist`
        : `cannot be resolved: "${detail.document}" has nothing at "${toPointer(detail.tokens)}"`
    case "invalid-pointer":
      return "cannot be resolved: its fragment is not a JSON Pointer"
    case "cycle-without-content":
      return "is circular: it leads back to itself through references only"
    case "error":
    case "not-allowed":
      return `cannot be resolved: ${detail.cause === undefined ? `"${detail.document}" cannot be read` : causeMessage(detail.cause)}`
  }
}

/** The message of a reference error. */
export const referenceMessage = (ref: string, detail: RefErrorDetail): string =>
  `Reference ${JSON.stringify(ref)} ${reasonOf(detail)}`

/** The path of a site's `$ref` object in the document it is written in. */
const sitePath = (site: Site): string[] => [...(site.owner?.tokens ?? []), ...site.tokens]

export interface ReferenceFailures {
  /** One result per failed site, in order of source, range and message. */
  readonly errors: readonly LintResult[]
  /** The same sites as `UnresolvedReference`s, in the same order. */
  readonly unresolved: readonly UnresolvedReference[]
}

interface Failure {
  readonly result: LintResult
  readonly unresolved: UnresolvedReference
}

const failureOf = (site: Site, detail: RefErrorDetail, document: ParsedDocument | undefined): Failure => {
  const path: JsonPath = sitePath(site)
  const source = document?.source ?? null
  const message = referenceMessage(site.ref, detail)
  const at = [...path, "$ref"]
  const range = document?.locate(at, true)?.range ?? EMPTY_RANGE
  const result: LintResult = {
    code: REFERENCE_CODE,
    message,
    path: at,
    severity: 0,
    ...(source === null ? {} : { source }),
    range,
  }
  return { result, unresolved: { source, path, ref: site.ref, message } }
}

const compareFailures = (a: Failure, b: Failure): number =>
  codePointCompare(a.result.source ?? "", b.result.source ?? "") ||
  compareRanges(a.result.range, b.result.range) ||
  codePointCompare(a.result.message, b.result.message)

/** The failed `$ref` sites of a reference graph, by document id of the documents read. */
export const referenceFailures = (
  graph: ReferenceGraph,
  documents: ReadonlyMap<string, ParsedDocument>,
): ReferenceFailures => {
  const failures: Failure[] = []
  for (const site of graph.sites)
    if (site.kind === "ref" && site.error !== undefined)
      failures.push(failureOf(site, site.error, documents.get(site.document)))
  failures.sort(compareFailures)
  return {
    errors: failures.map((failure) => failure.result),
    unresolved: failures.map((failure) => failure.unresolved),
  }
}
