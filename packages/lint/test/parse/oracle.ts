// Spectral 6.17.1 as the oracle of the differential tests: its `Document` with the `Yaml` and `Json` parsers.

import { createRequire } from "node:module"
import { isDeepStrictEqual } from "node:util"
import type { JsonPath, LintResult, Range } from "../../src/core/index.ts"
import type { TextDocument } from "../../src/parse/types.ts"

const require = createRequire(import.meta.url)
const core = require("@stoplight/spectral-core") as {
  Document: new (text: string, parser: unknown, source?: string) => SpectralDocument
}
const parsers = require("@stoplight/spectral-parsers") as { Yaml: SpectralParser; Json: SpectralParser }
const yamlLib = require("@stoplight/yaml") as {
  getLocationForJsonPath: (result: unknown, path: JsonPath, closest?: boolean) => { range: Range } | undefined
}
const jsonLib = require("@stoplight/json") as {
  getLocationForJsonPath: (result: unknown, path: JsonPath, closest?: boolean) => { range: Range } | undefined
}

interface SpectralParser {
  parse: (text: string) => unknown
}

export interface SpectralDocument {
  readonly data: unknown
  readonly diagnostics: LintResult[]
  readonly parserResult: unknown
  getRangeForJsonPath(path: JsonPath, closest?: boolean): Range | undefined
}

export type ParserName = "yaml" | "json"

export const spectralDocument = (text: string, parser: ParserName, source?: string): SpectralDocument =>
  new core.Document(text, parser === "yaml" ? parsers.Yaml : parsers.Json, source)

/** The range Spectral's parser library gives with `closest` (Spectral's `Yaml` wrapper drops that argument). */
export const spectralClosestRange = (doc: SpectralDocument, parser: ParserName, path: JsonPath): Range | undefined =>
  (parser === "yaml" ? yamlLib : jsonLib).getLocationForJsonPath(doc.parserResult, path, true)?.range

/** A deep copy with plain objects in the source key order, so key order is compared too. */
export const plain = (
  value: unknown,
  orderOf?: (path: JsonPath) => readonly string[] | undefined,
  path: JsonPath = [],
): unknown => {
  if (Array.isArray(value)) return value.map((item, i) => plain(item, orderOf, [...path, i]))
  if (typeof value !== "object" || value === null) return value
  const keys = orderOf?.(path) ?? Object.keys(value)
  return keys.map((key) => [key, plain(Reflect.get(value, key), orderOf, [...path, key])])
}

/** Every path of the data (objects and arrays, keys in Spectral's order). */
export const allPaths = (value: unknown, path: JsonPath = [], out: JsonPath[] = []): JsonPath[] => {
  out.push(path)
  if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) {
      const segment = Array.isArray(value) ? Number(key) : key
      allPaths(Reflect.get(value, key), [...path, segment], out)
    }
  }
  return out
}

/** Spectral's result de-duplication key (`computeResultFingerprint`). */
const fingerprint = (result: LintResult): string =>
  `${result.code}${result.path.length > 0 ? JSON.stringify(result.path) : JSON.stringify(result.range)}${result.source ?? ""}${result.message}`

/** Diagnostics as Spectral's results would keep them: de-duplicated, in order. */
export const dedupe = (results: readonly LintResult[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const result of results) {
    const key = fingerprint(result)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(
      JSON.stringify([
        result.code,
        result.message,
        result.severity,
        result.path.map(String),
        result.range,
        result.source,
      ]),
    )
  }
  return out
}

export interface Comparison {
  readonly data: boolean
  readonly diagnostics: boolean
  readonly paths: number
  readonly rangeMismatches: string[]
  readonly keyOrder: boolean
}

const rangeText = (range: Range | undefined): string =>
  range === undefined ? "-" : `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`

/** Compares a document with Spectral's: data with key order, diagnostics, ranges of every path (sampled to `limit`). */
export const compareWithSpectral = (
  ours: TextDocument,
  theirs: SpectralDocument,
  parser: ParserName,
  limit = Infinity,
): Comparison => {
  const keyOrder = isDeepStrictEqual(
    plain(ours.data, (p) => ours.keyOrder?.(p)),
    plain(theirs.data),
  )
  const data = isDeepStrictEqual(sortedPlain(ours.data), sortedPlain(theirs.data))
  const diagnostics = isDeepStrictEqual(dedupe(ours.diagnostics), dedupe(theirs.diagnostics))
  const paths = allPaths(theirs.data)
  const step = Math.max(1, Math.floor(paths.length / limit))
  const rangeMismatches: string[] = []
  let checked = 0
  const probes = typeof theirs.data === "object" && theirs.data !== null
  for (let i = 0; i < paths.length; i += step) {
    const path = paths[i]!
    checked++
    if (probes && i % (step * 7) === 0) {
      for (const missing of [
        [...path, "~missing"],
        [...path, 9999],
        [...path, "0", "x"],
      ]) {
        compareRange({ ours, theirs, parser }, missing, rangeMismatches)
      }
    }
    compareRange({ ours, theirs, parser }, path, rangeMismatches)
  }
  return { data, diagnostics, paths: checked, rangeMismatches, keyOrder }
}

/** A deep copy with sorted keys: compares data regardless of key order. */
export const sortedPlain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortedPlain)
  if (typeof value !== "object" || value === null) return value
  return Object.keys(value)
    .sort()
    .map((key) => [key, sortedPlain(Reflect.get(value, key))])
}

interface Pair {
  readonly ours: TextDocument
  readonly theirs: SpectralDocument
  readonly parser: ParserName
}

const compareRange = ({ ours, theirs, parser }: Pair, path: JsonPath, out: string[]): void => {
  const exact = [rangeText(ours.locate(path, false)?.range), rangeText(theirs.getRangeForJsonPath(path, false))]
  const closest = [rangeText(ours.locate(path, true)?.range), rangeText(spectralClosestRange(theirs, parser, path))]
  if (exact[0] !== exact[1] || closest[0] !== closest[1]) {
    out.push(`${JSON.stringify(path)} ours ${exact[0]} / ${closest[0]} spectral ${exact[1]} / ${closest[1]}`)
  }
}
