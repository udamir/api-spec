// What native rules see beyond Spectral's context (design 13 F4–F7) and the places a report names: the path of a
// report, the extras of a report (a file location, the key, `from`, related places).

import {
  getString,
  isPathPrefix,
  type JsonPath,
  type ModelNode,
  type NativePlace,
  type NativeReport,
  type Suggestion,
} from "@api-spec/lint-core"
import type { RawExtras, RawPlace } from "./sink.ts"

const EMPTY: JsonPath = []
const NO_PLACES: readonly RawPlace[] = []
const NO_SUGGESTIONS: readonly Suggestion[] = []

/** The path of a place: `at` (default: the checked node, the root in `finalize`) plus `path` below it. */
export const placePath = (place: NativePlace | NativeReport, current: ModelNode | undefined): JsonPath => {
  const base = place.at?.path ?? current?.path ?? EMPTY
  return place.path === undefined || place.path.length === 0 ? base : [...base, ...place.path]
}

const rawPlace = (place: NativePlace, current: ModelNode | undefined): RawPlace => ({
  path: placePath(place, current),
  location: place.location,
  onKey: place.onKey === true,
  message: place.message,
})

/** True when a report names anything beyond its path and message. */
const hasExtras = (report: NativeReport): boolean =>
  report.location !== undefined ||
  report.onKey === true ||
  report.from !== undefined ||
  report.related !== undefined ||
  report.suggest !== undefined ||
  report.severity !== undefined ||
  report.documentationUrl !== undefined

/** The extras of a report; undefined when it names nothing beyond its path (the common case, no allocation). */
export const extrasOf = (report: NativeReport, current: ModelNode | undefined): RawExtras | undefined => {
  if (!hasExtras(report)) return undefined
  const { location, onKey, from, related, suggest, severity, documentationUrl } = report
  return {
    location,
    onKey: onKey === true,
    from: from === undefined ? undefined : rawPlace(from, current),
    related: related === undefined ? NO_PLACES : related.map((place) => rawPlace(place, current)),
    suggest: suggest ?? NO_SUGGESTIONS,
    severity,
    documentationUrl,
  }
}

/**
 * The reference node a node was reached through: its parent holds a `$ref` and the node is not written below it (the
 * crawl visits a target with its own path, under the referencing site). Redocly's `rawLocation` of a resolved node.
 */
export const referencedFrom = (node: ModelNode): ModelNode | undefined => {
  const parent = node.parent()
  if (parent === undefined || getString(parent.value, "$ref") === undefined) return undefined
  return isPathPrefix(parent.path, node.path) ? undefined : parent
}

/** The path of a node or a path. */
export const pathOf = (at: ModelNode | JsonPath): JsonPath => ("kind" in at ? at.path : at)
