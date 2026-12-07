// The node list of json-ref-resolver's dependency graph, which Spectral's `unreferencedReusableObject` reads through
// `documentInventory.graph.overallOrder()`: the entry, every document loaded, and every `$ref` target as
// `source#pointer`, except a local reference to one of its own ancestors, which json-ref-resolver leaves out.
// Definitions hoisted by the bundle count as referenced.

import { isPathPrefix, toPointer, type JsonPath } from "@api-spec/lint-core"
import type { ExternalRefs } from "./ref-map.ts"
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

/**
 * The site's target and, when it is reached through a chain of references, the chain's last target: api-ref-bundler
 * records one site per chain, json-ref-resolver one graph node per reference followed.
 */
const targetNodes = (site: Site, sourceOf: SourceOf): string[] => {
  const direct = nodeOf(site.normalized, sourceOf)
  // a target key of a whole document ends with `#`, a site's reference does not
  const last = site.target === undefined ? direct : nodeOf(site.target.key.replace(/#$/, ""), sourceOf)
  return last === direct ? [direct] : [direct, last]
}

const siteNodes = (state: BundleState, sourceOf: SourceOf): string[] =>
  (state.bundler?.graph.sites ?? [])
    .filter(
      (site) =>
        site.kind === "ref" && !isUnparsable(site) && !referencesAncestor(site) && !isHidden(site, state.documents),
    )
    .flatMap((site) => targetNodes(site, sourceOf))

const hoistedNodes = (hoisted: readonly JsonPath[], entry: string): string[] =>
  hoisted.map((path) => `${entry}#${toPointer(path).replace(/[^/]+/g, encodeURIComponent)}`)

/** json-ref-resolver's root node: the entry's source, `"root"` without one. */
export const rootNode = (entrySource: string | null): string => entrySource ?? "root"

/** Node names: the entry's source (`""` without one, as json-ref-resolver's base URI) before a pointer. */
const sourceOfIn =
  (state: BundleState, entrySource: string | null): SourceOf =>
  (id) =>
    id === state.entryId ? (entrySource ?? "") : id

export const graphNodes = (state: BundleState, entrySource: string | null): string[] => {
  const entry = entrySource ?? ""
  const sourceOf = sourceOfIn(state, entrySource)
  const nodes = new Set<string>([
    rootNode(entrySource),
    ...siteNodes(state, sourceOf),
    ...[...state.documents.keys()].filter((id) => id !== state.entryId),
    ...hoistedNodes(state.originMap?.hoisted ?? [], entry),
  ])
  return [...nodes]
}

/** The external references of the entry: their graph nodes, and whether they were read. */
export const externalRefs = (state: BundleState, entrySource: string | null): ExternalRefs => {
  const sourceOf = sourceOfIn(state, entrySource)
  const sites = new Map<string, Site>()
  for (const site of state.bundler?.graph.sites ?? [])
    if (site.kind === "ref" && site.document === state.entryId && !site.ref.startsWith("#"))
      sites.set(toPointer(sitePath(site)), site)
  return {
    node: (path) => {
      const site = sites.get(toPointer(path))
      return site === undefined ? undefined : nodeOf(site.normalized, sourceOf)
    },
    resolved: (path) => {
      const site = sites.get(toPointer(path))
      return site !== undefined && site.error === undefined && site.target !== undefined
    },
  }
}
