// Grouping, severity names and summaries, as spectral-formatters' `utils` compute them.

import type { LintResult, SeverityNumber } from "@api-spec/lint-core"

/** Results of one source, in input order. */
export interface SourceGroup {
  readonly source: string
  readonly results: LintResult[]
}

const MAX_ARRAY_INDEX = 4294967294

/** True for the keys that a JavaScript object enumerates first, in ascending numeric order (array indexes). */
const isArrayIndex = (key: string): boolean => {
  const n = Number(key)
  return Number.isInteger(n) && n >= 0 && n <= MAX_ARRAY_INDEX && String(n) === key
}

const compareIndexKeys = (a: SourceGroup, b: SourceGroup): number => Number(a.source) - Number(b.source)

/**
 * Spectral's `groupBySource`: results with a source, grouped in the order of the keys of the object Spectral builds
 * (array-index-like sources first, ascending, then insertion order). Results without a source are left out.
 */
export const groupBySource = (results: readonly LintResult[]): SourceGroup[] => {
  const groups = new Map<string, LintResult[]>()
  for (const result of results) {
    if (result.source === undefined) continue
    const list = groups.get(result.source)
    if (list === undefined) groups.set(result.source, [result])
    else list.push(result)
  }
  const indexed: SourceGroup[] = []
  const named: SourceGroup[] = []
  for (const [source, list] of groups) (isArrayIndex(source) ? indexed : named).push({ source, results: list })
  return [...indexed.sort(compareIndexKeys), ...named]
}

/** Spectral's `getHighestSeverity`: the most severe (lowest) severity, hint for no results. */
export const highestSeverity = (results: readonly LintResult[]): SeverityNumber => {
  let highest: SeverityNumber = 3
  for (const result of results) if (result.severity < highest) highest = result.severity
  return highest
}

/** Spectral's `getSeverityName`. */
export const SEVERITY_NAMES = ["error", "warning", "information", "hint"] as const satisfies Record<
  SeverityNumber,
  string
>

/** Spectral's `getColorForSeverity` (chalk colour names). */
export const SEVERITY_COLORS = ["red", "yellow", "blue", "white"] as const satisfies Record<SeverityNumber, string>

const pluralize = (word: string, count: number): string => (count === 1 ? word : `${word}s`)

type Counts = [number, number, number, number]

const count = (results: readonly LintResult[], into: Counts): Counts => {
  for (const result of results) into[result.severity]++
  return into
}

const printCounts = ([errors, warnings, infos, hints]: Counts): string => {
  const total = errors + warnings + infos + hints
  return (
    `${total}${pluralize(" problem", total)} (${errors}${pluralize(" error", errors)}, ` +
    `${warnings}${pluralize(" warning", warnings)}, ${infos}${pluralize(" info", infos)}, ` +
    `${hints}${pluralize(" hint", hints)})`
  )
}

/** Spectral's `getSummaryForSource`, for a non-empty group. */
export const summaryForSource = (results: readonly LintResult[]): string => printCounts(count(results, [0, 0, 0, 0]))

/** Spectral's `getSummary` over the grouped results (results without a source are not counted); null for none. */
export const summary = (groups: readonly SourceGroup[]): string | null => {
  const counts: Counts = [0, 0, 0, 0]
  for (const group of groups) count(group.results, counts)
  return groups.length === 0 ? null : printCounts(counts)
}

/** 1-based `line:column` of a result's start, as most formats print it. */
export const startLine = (result: LintResult): number => result.range.start.line + 1
export const startColumn = (result: LintResult): number => result.range.start.character + 1
