// The node list of json-ref-resolver's dependency graph, which Spectral's `unreferencedReusableObject` reads through
// `documentInventory.graph.overallOrder()`: the entry, every document loaded, and every `$ref` target as
// `source#pointer`, except a local reference to one of its own ancestors, which json-ref-resolver leaves out.
// Definitions hoisted by the bundle count as referenced.

import { isPathPrefix, toPointer, type JsonPath } from "@fast-lint/core"
import { parseRef, type Site } from "api-ref-bundler"
import type { BundleState } from "./bundle.ts"
import { isHidden, sitePath } from "./ref-errors.ts"

/** json-ref-resolver drops a pointer without a leading `/` before adding it to the graph. */
const isUnparsable = (site: Site): boolean => site.error?.type === "invalid-pointer" && !/#\//.test(site.ref)

const referencesAncestor = (site: Site): boolean => {
  if (!site.ref.startsWith("#")) return false
  const tokens = parseRef(site.ref, site.document).tokens
  return tokens !== undefined && tokens.length > 0 && isPathPrefix(tokens, sitePath(site))
}

type SourceOf = (id: string) => string

const nodeOf = (normalized: string, sourceOf: SourceOf): string => {
  const hash = normalized.indexOf("#")
  return hash === -1 ? sourceOf(normalized) : sourceOf(normalized.slice(0, hash)) + normalized.slice(hash)
}

const siteNodes = (state: BundleState, sourceOf: SourceOf): string[] =>
  (state.bundler?.graph.sites ?? [])
    .filter(
      (site) =>
        site.kind === "ref" && !isUnparsable(site) && !referencesAncestor(site) && !isHidden(site, state.documents),
    )
    .map((site) => nodeOf(site.normalized, sourceOf))

const hoistedNodes = (hoisted: readonly JsonPath[], entry: string): string[] =>
  hoisted.map((path) => `${entry}#${toPointer(path).replace(/[^/]+/g, encodeURIComponent)}`)

export const graphNodes = (state: BundleState, entrySource: string | null): string[] => {
  const entry = entrySource ?? ""
  const sourceOf: SourceOf = (id) => (id === state.entryId ? entry : id)
  const nodes = new Set<string>([
    entry,
    ...siteNodes(state, sourceOf),
    ...[...state.documents.keys()].map(sourceOf),
    ...hoistedNodes(state.originMap?.hoisted ?? [], entry),
  ])
  return [...nodes]
}
