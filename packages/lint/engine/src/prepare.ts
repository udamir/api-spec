// spectral-core `prepareResults`: de-duplication by fingerprint, then the deterministic sort (D-04).

import {
  numericCollator,
  sign,
  textCollator,
  type Collator,
  type LintResult,
  type Position,
  type Range,
} from "@aspec/lint-core"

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

/** De-duplicates (first wins) and sorts (stable), as Spectral's runner does. */
export const prepareResults = (results: readonly LintResult[]): LintResult[] => {
  const seen = new Set<string>()
  const unique: LintResult[] = []
  for (const result of results) {
    const id = fingerprint(result)
    if (seen.has(id)) continue
    seen.add(id)
    unique.push(result)
  }
  return unique.sort(compareResults)
}
