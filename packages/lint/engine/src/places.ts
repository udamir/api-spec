// Where raw paths are written (spectral-core `processTargetResults`' associated item: resolved path → written node →
// bundle source map → file), and the location conventions beyond Spectral's (design 13 F1, F2, F6): the missing
// member kept in a result's path, key ranges, related locations, places in a file of the bundle.

import {
  EMPTY_RANGE,
  type FileLocation,
  type JsonPath,
  type Location,
  type ParsedDocument,
  type Range,
  type RelatedLocation,
  type RuleLocations,
} from "@aspec/lint-core"
import type { Bundle, Inventory } from "@aspec/lint-resolver"
import { closestPath, decodeSegment } from "./print.ts"
import type { RawPlace, Tree } from "./sink.ts"

export interface PlaceEnv {
  /** The entry document: Spectral's unresolved tree and document. */
  readonly entry: ParsedDocument
  readonly inventory: Inventory
  /** The tree resolved rules ran on (Spectral's resolved tree; the entry data when not dereferenced). */
  readonly resolvedTree: () => unknown
  /** False for ProtoAPI, which is never dereferenced: resolved paths map like unresolved ones. */
  readonly dereferenced: boolean
  /** The documents of the bundle by source, for places in a file. */
  readonly bySource: () => ReadonlyMap<string | null, ParsedDocument>
}

/** Where a raw path is written: Spectral's associated item. */
export interface Located {
  readonly document: ParsedDocument
  /** The deepest existing node. */
  readonly path: JsonPath
  /** Spectral's `missingPropertyPath`; undefined when there is no associated item. */
  readonly missingPropertyPath: JsonPath | undefined
  /** The requested node in `document`, missing members included (F1). */
  readonly member: JsonPath
  /** False when Spectral found no associated item: the result has no source. */
  readonly sourced: boolean
}

const fromInventory = (env: PlaceEnv, path: JsonPath, resolved: boolean): Located => {
  const origin = env.inventory.origin(path, resolved)
  if (origin === null) {
    const closest = closestPath(env.resolvedTree(), path)
    return { document: env.entry, path: closest, missingPropertyPath: undefined, member: path, sourced: false }
  }
  const missingPropertyPath = origin.missing.length === 0 ? origin.path : [...origin.path, ...origin.missing]
  return {
    document: origin.document,
    path: origin.path,
    missingPropertyPath,
    member: missingPropertyPath,
    sourced: true,
  }
}

/** A raw path of a tree, decoded as Spectral decodes result paths. */
export const locateInTree = (env: PlaceEnv, tree: Tree, raw: JsonPath): Located => {
  const path = raw.map(decodeSegment)
  if (tree === "unresolved") {
    const closest = closestPath(env.entry.data, path)
    return { document: env.entry, path: closest, missingPropertyPath: path, member: path, sourced: true }
  }
  return fromInventory(env, path, tree === "model-raw" ? false : env.dereferenced)
}

/** The documents of a bundle by source, built on first use (every document of a bundle has its own source). */
export const sourceIndex = (bundle: Bundle): (() => ReadonlyMap<string | null, ParsedDocument>) => {
  let index: Map<string | null, ParsedDocument> | undefined
  return () => {
    if (index !== undefined) return index
    index = new Map()
    for (const document of bundle.sources.values()) index.set(document.source, document)
    return index
  }
}

/** A document a place names that the bundle does not have: no data, no ranges. */
const unknownDocument = (source: string | null, entry: ParsedDocument): ParsedDocument => ({
  source,
  data: undefined,
  diagnostics: [],
  index: entry.index,
  locate: () => undefined,
})

/** A place in a file of the bundle (its own path, not the bundle's). */
export const locateInFile = (env: PlaceEnv, location: FileLocation): Located => {
  const document = env.bySource().get(location.source) ?? unknownDocument(location.source, env.entry)
  const path = closestPath(document.data, location.path)
  return { document, path, missingPropertyPath: location.path, member: location.path, sourced: true }
}

/**
 * The node's location. Spectral asks for the closest range, which only its `Json` parser honours (adapters README
 * "closest"). A document can span files (a ProtoAPI module), so the source is the location's.
 */
export const locationOf = (located: Located): Location | undefined => {
  const { document, path } = located
  return document.locate(path, document.parser !== "yaml")
}

/** The result's source: none without an associated item (Spectral), else the file the node is written in. */
export const sourceOf = (located: Located, location: Location | undefined): string | undefined =>
  located.sourced ? ((location === undefined ? located.document.source : location.source) ?? undefined) : undefined

/** The range of the key of the closest node (Redocly's `reportOnKey`); the node's own range where it has no key. */
export const keyRange = (located: Located, location: Location | undefined): Range =>
  located.document.locateKey?.(located.path, true)?.range ?? location?.range ?? EMPTY_RANGE

/** A result's path under the rule's conventions: the missing member kept (F1) or the closest node (Spectral). */
export const resultPath = (located: Located, locations: RuleLocations | undefined): JsonPath =>
  locations?.missingMember === "member" ? located.member : located.path

const relatedLocation = (place: RawPlace, tree: Tree, env: PlaceEnv, locations: RuleLocations): RelatedLocation => {
  const located = place.location === undefined ? locateInTree(env, tree, place.path) : locateInFile(env, place.location)
  const location = locationOf(located)
  const source = sourceOf(located, location)
  const onKey = place.onKey && locations.keys === true
  return {
    ...(source === undefined ? {} : { source }),
    path: resultPath(located, locations),
    range: onKey ? keyRange(located, location) : (location?.range ?? EMPTY_RANGE),
    ...(onKey ? { onKey } : {}),
    ...(place.message === undefined ? {} : { message: place.message }),
  }
}

/** `from` and `related` of a result, when the rule keeps related locations (F6). */
export const relatedOf = (
  extras: { readonly from: RawPlace | undefined; readonly related: readonly RawPlace[] },
  tree: Tree,
  env: PlaceEnv,
  locations: RuleLocations,
): { from?: RelatedLocation; related?: RelatedLocation[] } => {
  const from = extras.from === undefined ? undefined : relatedLocation(extras.from, tree, env, locations)
  const related = extras.related.map((place) => relatedLocation(place, tree, env, locations))
  return {
    ...(from === undefined ? {} : { from }),
    ...(related.length === 0 ? {} : { related }),
  }
}
