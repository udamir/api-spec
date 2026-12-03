// Spectral's `json`, `code-climate` / `gitlab`, `text`, `teamcity` and `github-actions` formats.

import type { LintResult } from "@fast-lint/core"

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

const teamcityResult = (result: LintResult, source: string): string => {
  const code = escapeTeamcity(result.code)
  const severity = SEVERITY_NAMES[result.severity]
  const message = escapeTeamcity(result.message)
  const documentation = result.documentationUrl ? ` -- ${escapeTeamcity(result.documentationUrl)}` : ""
  return (
    `##teamcity[inspectionType category='openapi' id='${code}' name='${code}' description='${severity} -- ${message}${documentation}']\n` +
    `##teamcity[inspection typeId='${code}' file='${source}' line='${startLine(result)}' message='${severity} -- ${message}']`
  )
}

/** Spectral's `teamcity`: an inspection type and an inspection per result with a source (the file is not escaped). */
export const teamcity = (results: readonly LintResult[]): string =>
  groupBySource(results)
    .flatMap(({ source, results: list }) => list.map((result) => teamcityResult(result, source)))
    .join("\n")

const ANNOTATION_TYPES = ["error", "warning", "notice", "notice"] as const

/** Spectral's `github-actions`: workflow commands; only line breaks in the message are escaped. */
export const githubActions = (results: readonly LintResult[], options: FormatOptions): string =>
  results
    .map((result) => {
      const params =
        `title=${result.code},file=${relativeSource(result, options)},col=${startColumn(result)},` +
        `endColumn=${result.range.end.character + 1},line=${startLine(result)},endLine=${result.range.end.line + 1}`
      const link = documentationLink(result.code, options)
      const documentation = link ? `%0ADocumentation: ${link}` : ""
      return `::${ANNOTATION_TYPES[result.severity]} ${params}::${result.message.replace(/\n/g, "%0A")}${documentation}`
    })
    .join("\n")
