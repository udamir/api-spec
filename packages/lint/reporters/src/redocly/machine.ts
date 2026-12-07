// Redocly's machine-readable formats: `json` (`{ totals, version, problems }`), `codeclimate` and `github-actions`.

import type { Suggestion } from "@api-spec/lint-core"

import { keyOrder, type ProblemKey } from "./order.ts"
import { isAbsoluteUrl, nodeRelative, type Place, type Problem } from "./problem.ts"
import type { RedoclyTotals } from "./types.ts"

const locationJson = (place: Place): Record<string, unknown> => ({
  source: { ref: place.ref },
  pointer: place.pointer,
  reportOnKey: place.reportOnKey,
  start: place.start,
  end: place.end,
})

/** `from` with its source as Redocly's `json` writes it (`path.relative(cwd, ref || cwd)` for a path). */
const fromJson = (place: Place, cwd: string | undefined): Record<string, unknown> => ({
  source: {
    ref: isAbsoluteUrl(place.absolute) || cwd === undefined ? place.absolute : nodeRelative(cwd, place.absolute || cwd),
  },
  pointer: place.pointer,
})

const memberOf = (problem: Problem, key: ProblemKey, cwd: string | undefined): unknown => {
  if (key === "location") return [locationJson(problem.location)]
  if (key === "from") return problem.from === undefined ? undefined : fromJson(problem.from, cwd)
  if (key === "forceSeverity") return problem.severity
  return problem[key]
}

const problemJson = (problem: Problem, cwd: string | undefined): Record<string, unknown> => {
  const out: Record<string, unknown> = { ruleId: problem.ruleId, severity: problem.severity }
  for (const key of keyOrder(problem)) out[key] = memberOf(problem, key, cwd)
  return out
}

export interface JsonInput {
  readonly problems: readonly Problem[]
  readonly totals: RedoclyTotals
  readonly version: string
  readonly cwd: string | undefined
}

/** Redocly's `json`: two-space indentation, no final newline. */
export const json = ({ problems, totals, version, cwd }: JsonInput): string =>
  JSON.stringify({ totals, version, problems: problems.map((problem) => problemJson(problem, cwd)) }, null, 2)

const CODECLIMATE_SEVERITY = { error: "critical", warn: "minor" } as const

/** Redocly's `codeclimate`: the fingerprint is `<ruleId>-<pointer>`; no final newline. */
export const codeclimate = (problems: readonly Problem[]): string =>
  JSON.stringify(
    problems.map((problem) => ({
      description: problem.message,
      location: { path: problem.location.ref, lines: { begin: problem.location.start.line } },
      severity: CODECLIMATE_SEVERITY[problem.severity],
      fingerprint: `${problem.ruleId}-${problem.location.pointer}`,
    })),
    null,
    2,
  )

/** Redocly's "Did you mean" lines (at most five suggestions). */
export const didYouMean = (suggest: readonly Suggestion[]): string => {
  if (suggest.length === 0) return ""
  if (suggest.length === 1) return `Did you mean: ${String(suggest[0])} ?\n\n`
  return `Did you mean:\n  - ${suggest.slice(0, 5).join("\n  - ")}\n\n`
}

const escapeData = (text: string): string => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")

const escapeProperty = (text: string): string => escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C")

const workflowCommand = (problem: Problem): string => {
  const { location, severity } = problem
  const suggest = didYouMean(problem.suggest)
  const reference = problem.reference === undefined ? "" : `Reference: ${problem.reference}\n\n`
  const message = problem.message + (suggest === "" && reference === "" ? "" : "\n\n") + suggest + reference
  const properties: readonly (readonly [string, string | number])[] = [
    ["title", problem.ruleId],
    ["file", location.ref],
    ["line", location.start.line],
    ["col", location.start.col],
    ["endLine", location.end.line],
    ["endColumn", location.end.col],
  ]
  const written = properties.map(([name, value]) => `${name}=${escapeProperty(String(value))}`).join(",")
  return `::${severity === "error" ? "error" : "warning"} ${written}::${escapeData(message)}\n`
}

/** Redocly's `github-actions`: one workflow command per problem, with its end position and documentation link. */
export const githubActions = (problems: readonly Problem[]): string => problems.map(workflowCommand).join("")
