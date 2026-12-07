// The `json`, `code-climate` / `gitlab`, `text`, `teamcity` and `github-actions` formats (Spectral's, escaped fully
// unless `spectralCompat`).

import type { LintResult } from "@api-spec/lint-core"

import { groupBySource, SEVERITY_NAMES, startColumn, startLine } from "./group.ts"
import { relativePath } from "./paths.ts"
import { documentationLink } from "./rules.ts"
import type { FormatOptions } from "./types.ts"

const copyRange = (result: LintResult): LintResult["range"] => ({
  start: { line: result.range.start.line, character: result.range.start.character },
  end: { line: result.range.end.line, character: result.range.end.character },
})

/** Spectral's `json`: the results as a tab-indented array; `documentationUrl` only when set. */
export const json = (results: readonly LintResult[]): string =>
  JSON.stringify(
    results.map((result) => ({
      code: result.code,
      path: result.path,
      message: result.message,
      severity: result.severity,
      range: copyRange(result),
      source: result.source,
      ...(result.documentationUrl ? { documentationUrl: result.documentationUrl } : {}),
    })),
    null,
    "\t",
  )

/** The source relative to `cwd`, `.` for a result without a source (Spectral's `relative(process.cwd(), source)`). */
export const relativeSource = (result: LintResult, options: FormatOptions): string =>
  relativePath(options.cwd ?? "", result.source ?? "")

const CODE_CLIMATE_SEVERITY = ["critical", "major", "minor", "info"] as const

/** Spectral's `code-climate` (GitLab Code Quality): the fingerprint is `<path>:<dotted JSON path>:<code>`, not a hash. */
export const codeClimate = (results: readonly LintResult[], options: FormatOptions): string =>
  JSON.stringify(
    results.map((result) => {
      const path = relativeSource(result, options)
      return {
        type: "issue",
        check_name: result.code,
        description: result.message,
        categories: ["Style"],
        location: {
          path,
          positions: {
            begin: { line: result.range.start.line, column: result.range.start.character },
            end: { line: result.range.end.line, column: result.range.end.character },
          },
        },
        severity: CODE_CLIMATE_SEVERITY[result.severity],
        fingerprint: `${path}:${result.path.join(".")}:${result.code}`,
      }
    }),
    null,
    "\t",
  )

const withDocumentation = (result: LintResult, separator: string): string =>
  result.documentationUrl ? `${separator}${result.documentationUrl}` : ""

/** Spectral's `text`: one line per result with a source. */
export const text = (results: readonly LintResult[]): string =>
  groupBySource(results)
    .flatMap(({ source, results: list }) =>
      list.map(
        (result) =>
          `${source}:${startLine(result)}:${startColumn(result)} ${SEVERITY_NAMES[result.severity]} ` +
          `${result.code} "${result.message}"${withDocumentation(result, " ")}`,
      ),
    )
    .join("\n")

/** TeamCity service-message escaping. */
const escapeTeamcity = (value: string): string =>
  value
    .replace(/\|/g, "||")
    .replace(/'/g, "|'")
    .replace(/\n/g, "|n")
    .replace(/\r/g, "|r")
    .replace(/\u0085/g, "|x")
    .replace(/\u2028/g, "|l")
    .replace(/\u2029/g, "|p")
    .replace(/\[/g, "|[")
    .replace(/\]/g, "|]")

const teamcityResult = (result: LintResult, source: string, options: FormatOptions): string => {
  const file = options.spectralCompat === true ? source : escapeTeamcity(source)
  const code = escapeTeamcity(result.code)
  const severity = SEVERITY_NAMES[result.severity]
  const message = escapeTeamcity(result.message)
  const documentation = result.documentationUrl ? ` -- ${escapeTeamcity(result.documentationUrl)}` : ""
  return (
    `##teamcity[inspectionType category='openapi' id='${code}' name='${code}' description='${severity} -- ${message}${documentation}']\n` +
    `##teamcity[inspection typeId='${code}' file='${file}' line='${startLine(result)}' message='${severity} -- ${message}']`
  )
}

/**
 * `teamcity`: an inspection type and an inspection per result with a source. Every value is escaped; with
 * `spectralCompat` the file is not, as in Spectral.
 */
export const teamcity = (results: readonly LintResult[], options: FormatOptions): string =>
  groupBySource(results)
    .flatMap(({ source, results: list }) => list.map((result) => teamcityResult(result, source, options)))
    .join("\n")

const ANNOTATION_TYPES = ["error", "warning", "notice", "notice"] as const

/** Workflow-command data escaping (`@actions/core` `escapeData`). */
const escapeData = (value: string): string => value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")

/** Workflow-command property escaping (`@actions/core` `escapeProperty`). */
const escapeProperty = (value: string): string => escapeData(value).replace(/:/g, "%3A").replace(/,/g, "%2C")

/** Spectral escapes only line feeds of the message, and no property. */
const SPECTRAL_ESCAPING = { data: (value: string) => value.replace(/\n/g, "%0A"), property: (value: string) => value }
const FULL_ESCAPING = { data: escapeData, property: escapeProperty }

/**
 * `github-actions`: workflow commands with `@actions/core`'s escaping of properties and data. With `spectralCompat`,
 * Spectral's escaping: line feeds of the message only (the documentation link and the properties as they are).
 */
export const githubActions = (results: readonly LintResult[], options: FormatOptions): string => {
  const compat = options.spectralCompat === true
  const escape = compat ? SPECTRAL_ESCAPING : FULL_ESCAPING
  return results
    .map((result) => {
      const params =
        `title=${escape.property(result.code)},file=${escape.property(relativeSource(result, options))},` +
        `col=${startColumn(result)},endColumn=${result.range.end.character + 1},line=${startLine(result)},` +
        `endLine=${result.range.end.line + 1}`
      const link = documentationLink(result.code, options)
      const documentation = link ? `%0ADocumentation: ${compat ? link : escapeData(link)}` : ""
      return `::${ANNOTATION_TYPES[result.severity]} ${params}::${escape.data(result.message)}${documentation}`
    })
    .join("\n")
}
