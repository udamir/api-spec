// The last step of a run: identical results are given once, and results are ordered by source, range, code and message
// (strings by code point), then by path and severity, so the order is the same on every run and platform.

import { codePointCompare, compareRanges, type LintResult } from "../core/index.ts"

/** The identity of a result: two results with the same code, source, path, range and message are the same problem. */
export const fingerprint = (result: LintResult): string =>
  JSON.stringify([
    result.code,
    result.source ?? null,
    result.path.map(String),
    result.range.start.line,
    result.range.start.character,
    result.range.end.line,
    result.range.end.character,
    result.message,
  ])

const comparePaths = (a: LintResult["path"], b: LintResult["path"]): number => {
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i++) {
    const order = codePointCompare(String(a[i]), String(b[i]))
    if (order !== 0) return order
  }
  return a.length - b.length
}

/** The order of results: source (none first), range, code, message, path, severity. */
export const compareResults = (a: LintResult, b: LintResult): number =>
  codePointCompare(a.source ?? "", b.source ?? "") ||
  compareRanges(a.range, b.range) ||
  codePointCompare(a.code, b.code) ||
  codePointCompare(a.message, b.message) ||
  comparePaths(a.path, b.path) ||
  a.severity - b.severity

/** The results without repeats (the first of identical results is kept), in order. */
export const prepareResults = (results: readonly LintResult[]): LintResult[] => {
  const seen = new Set<string>()
  const unique: LintResult[] = []
  for (const result of results) {
    const key = fingerprint(result)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(result)
  }
  return unique.sort(compareResults)
}
