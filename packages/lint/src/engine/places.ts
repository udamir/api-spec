// Where a rule result is written. A path of the walked data (the bundle, or the resolved tree, whose paths map back to
// the bundle first) goes through the bundle source map to the file it is written in and the path there; a member
// that does not exist is kept in the path, while the range is the closest existing node's. A report at the key of a
// member gets the key's range. A place in a file (`FileLocation`) is located in that file directly.

import {
  EMPTY_RANGE,
  type FileLocation,
  type JsonPath,
  type Location,
  type ParsedDocument,
  type Range,
  type RelatedLocation,
} from "../core/index.ts"
import type { Bundle } from "../resolve/index.ts"
import type { RawPlace, Tree } from "./sink.ts"

export interface PlaceEnv {
  readonly bundle: Bundle
  /** The bundle path of a path of the resolved tree. */
  readonly bundlePath: (path: JsonPath) => JsonPath
  /** The parsed documents of the bundle by source. */
  readonly bySource: () => ReadonlyMap<string | null, ParsedDocument>
}

/** A place in a file: its source (`null`: source-less), its path there, its range and whether the range is a key's. */
export interface Located {
  readonly source: string | null
  readonly path: JsonPath
  readonly range: Range
  readonly onKey: boolean
  /** The place is written in the entry document. */
  readonly inEntry: boolean
}

/** Result paths name every segment as a string (a pointer's tokens). */
const stringPath = (path: JsonPath): string[] => path.map(String)

/** The location of the key of the member at `path`, when the report is on a key and the document has key ranges. */
const keyLocation = (document: ParsedDocument | undefined, path: JsonPath, onKey: boolean): Location | undefined =>
  onKey && path.length > 0 ? document?.locateKey?.(path, true) : undefined

/** A place of the walked data. `onKey`: the range of the member's key, where the document has one. */
export const locateInTree = (env: PlaceEnv, tree: Tree, raw: JsonPath, onKey: boolean): Located => {
  const path = tree === "model-resolved" ? env.bundlePath(raw) : raw
  const { bundle } = env
  const origin = bundle.origin(path)
  const document = bundle.document
  const key = keyLocation(document, path, onKey)
  const location: Location | undefined = key ?? document.locate(path, true)
  return {
    source: location?.source ?? origin.source,
    path: stringPath(origin.path),
    range: location?.range ?? EMPTY_RANGE,
    onKey: key !== undefined,
    inEntry: origin.source === bundle.entry.source,
  }
}

/** The parsed documents of a bundle by source (the first of a source), built on first use. */
export const sourceIndex = (bundle: Bundle): (() => ReadonlyMap<string | null, ParsedDocument>) => {
  let index: Map<string | null, ParsedDocument> | undefined
  return () =>
    (index ??= new Map([...bundle.sources.values()].toReversed().map((document) => [document.source, document])))
}

/** A place in a file of the bundle, as a report names it. */
export const locateInFile = (env: PlaceEnv, place: FileLocation, onKey: boolean): Located => {
  const document = env.bySource().get(place.source)
  const key = keyLocation(document, place.path, onKey)
  const location = key ?? document?.locate(place.path, true)
  return {
    source: location?.source ?? place.source,
    path: stringPath(place.path),
    range: location?.range ?? EMPTY_RANGE,
    onKey: key !== undefined,
    inEntry: place.source === env.bundle.entry.source,
  }
}

/** A related place of a report: in a file, or a path of the same tree as the result's. */
export const relatedOf = (env: PlaceEnv, tree: Tree, place: RawPlace, keys: boolean): RelatedLocation => {
  const onKey = keys && place.onKey
  const located =
    place.location === undefined ? locateInTree(env, tree, place.path, onKey) : locateInFile(env, place.location, onKey)
  return {
    ...(located.source === null ? {} : { source: located.source }),
    path: located.path,
    range: located.range,
    ...(located.onKey ? { onKey: true } : {}),
    ...(place.message === undefined ? {} : { message: place.message }),
  }
}
