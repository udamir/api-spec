// Shared wording of the formats: severity names, the rule label, grouping by source and the problem counts.

import type { LintResult, SeverityNumber } from "../core/index.ts"

/** The name of each severity, by its number. */
export const SEVERITY_NAMES = ["error", "warning", "info", "hint"] as const satisfies Record<SeverityNumber, string>

/** The rule of a result as one word: `tool/code` for a result of an external tool, `code` for the native engine. */
export const ruleLabel = (result: LintResult): string =>
  result.tool === undefined ? result.code : `${result.tool}/${result.code}`

/** The results of one source, in the order given. */
export interface SourceGroup {
  /** The source; undefined for the results without one. */
  readonly source: string | undefined
  readonly results: LintResult[]
}

/** Groups results by source, the groups in the order of their first result, each group's results in the order given. */
export const groupBySource = (results: readonly LintResult[]): SourceGroup[] => {
  const groups = new Map<string | undefined, SourceGroup>()
  for (const result of results) {
    const group = groups.get(result.source)
    if (group === undefined) groups.set(result.source, { source: result.source, results: [result] })
    else group.results.push(result)
  }
  return [...groups.values()]
}

/** The most severe severity of non-empty results (the lowest number). */
export const highestSeverity = (results: readonly LintResult[]): SeverityNumber =>
  results.reduce<SeverityNumber>((highest, result) => (result.severity < highest ? result.severity : highest), 3)

const plural = (count: number, word: string, many: string): string => `${count} ${count === 1 ? word : many}`

/** `3 problems (1 error, 2 warnings, 0 infos, 0 hints)`. */
export const summary = (results: readonly LintResult[]): string => {
  const counts: [number, number, number, number] = [0, 0, 0, 0]
  for (const result of results) counts[result.severity]++
  const [errors, warnings, infos, hints] = counts
  const parts = [
    plural(errors, "error", "errors"),
    plural(warnings, "warning", "warnings"),
    plural(infos, "info", "infos"),
    plural(hints, "hint", "hints"),
  ]
  return `${plural(results.length, "problem", "problems")} (${parts.join(", ")})`
}

/** The lines of a message (`\n`, `\r\n` and `\r` end a line). */
export const messageLines = (message: string): string[] => message.split(/\r\n?|\n/)
