// spectral-core `prepareResults`: de-duplication by fingerprint, then the deterministic sort (D-04).

import {
  numericCollator,
  sign,
  textCollator,
  type Collator,
  type LintResult,
  type Position,
  type Range,
} from "@api-spec/lint-core"

const rangeText = ({ start, end }: Range): string =>
  `{"start":{"line":${start.line},"character":${start.character}},"end":{"line":${end.line},"character":${end.character}}}`

/**
 * Results located at a range their rule named (`Report.range`): several nodes of the source can share a document path
 * (a GraphQL type's definition and its extensions), so the range tells them apart.
 */
export const RANGED: WeakSet<LintResult> = new WeakSet()

/**
 * Spectral's `computeResultFingerprint`: code, path (or range at the root), source and message; the range too for a
 * result located at a range its rule named.
 */
export const fingerprint = (result: LintResult): string => {
  let id = result.code + (result.path.length > 0 ? JSON.stringify(result.path) : rangeText(result.range))
  if (RANGED.has(result) && result.path.length > 0) id += rangeText(result.range)
  if (result.source !== undefined) id += result.source
  return id + result.message
}

const compareOptional = (left: string | undefined, right: string | undefined, collator: Collator): number => {
  if (left === undefined) return right === undefined ? 0 : -1
  if (right === undefined) return 1
  return sign(collator.compare(left, right))
}

const comparePosition = (left: Position, right: Position): number =>
  sign(left.line - right.line) || sign(left.character - right.character)

/** Spectral's `compareResults`: source, start position, code (numeric), path joined with commas. */
export const compareResults = (left: LintResult, right: LintResult): number =>
  compareOptional(left.source, right.source, textCollator) ||
  comparePosition(left.range.start, right.range.start) ||
  compareOptional(left.code, right.code, numericCollator) ||
  sign(textCollator.compare(left.path.join(), right.path.join()))

/** The results with distinct fingerprints, the first of each. */
const unique = (results: readonly LintResult[]): LintResult[] => {
  const seen = new Set<string>()
  const out: LintResult[] = []
  for (const result of results) {
    const id = fingerprint(result)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(result)
  }
  return out
}

/**
 * The rank of each distinct value in the collator's order (values it finds equal share a rank): the sort compares
 * numbers instead of collating the same sources and codes at every comparison.
 */
const ranks = (values: Iterable<string>, collator: Collator): Map<string, number> => {
  const rank = new Map<string, number>()
  let previous: string | undefined
  let current = 0
  for (const value of [...new Set(values)].sort(collator.compare)) {
    if (previous !== undefined && collator.compare(previous, value) !== 0) current++
    rank.set(value, current)
    previous = value
  }
  return rank
}

/** A result with its sort keys. */
interface Keyed {
  readonly result: LintResult
  /** -1: no source (first). */
  readonly source: number
  readonly line: number
  readonly character: number
  readonly code: number
  /** The joined path, on first need. */
  path: string | undefined
  readonly index: number
}

const definedSources = function* (results: readonly LintResult[]): Generator<string> {
  for (const { source } of results) if (source !== undefined) yield source
}

const joined = (keyed: Keyed): string => (keyed.path ??= keyed.result.path.join())

const compareKeyed = (a: Keyed, b: Keyed): number =>
  a.source - b.source ||
  sign(a.line - b.line) ||
  sign(a.character - b.character) ||
  a.code - b.code ||
  sign(textCollator.compare(joined(a), joined(b))) ||
  a.index - b.index

/**
 * The results in the order of `compareResults`, stable: sources and codes by rank, positions as numbers, and the
 * joined path, collated, only for results that tie on all of them (joined once per result).
 */
const sorted = (results: readonly LintResult[]): LintResult[] => {
  const sources = ranks(definedSources(results), textCollator)
  const codes = ranks(
    results.map((result) => result.code),
    numericCollator,
  )
  const keyed = results.map((result, index): Keyed => ({
    result,
    source: result.source === undefined ? -1 : Number(sources.get(result.source)),
    line: result.range.start.line,
    character: result.range.start.character,
    code: Number(codes.get(result.code)),
    path: undefined,
    index,
  }))
  return keyed.sort(compareKeyed).map((entry) => entry.result)
}

/** De-duplicates (first wins) and sorts (stable), as Spectral's runner does. */
export const prepareResults = (results: readonly LintResult[]): LintResult[] => sorted(unique(results))
