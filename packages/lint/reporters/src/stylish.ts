// Spectral's `stylish` (the CLI default) and `pretty` formats.

import { printDotPath, type LintResult } from "@api-spec/lint-core"

import { paint, type StyleName } from "./ansi.ts"
import { groupBySource, highestSeverity, SEVERITY_COLORS, SEVERITY_NAMES, summary } from "./group.ts"
import { EMPTY_ROW, NO_PADDING, renderRows, type Padding, type Row } from "./layout.ts"
import { textTable } from "./table.ts"
import type { FormatOptions } from "./types.ts"

const formatRange = (result: LintResult): string =>
  ` ${result.range.start.line + 1}:${result.range.start.character + 1}`

const stylishRow = (result: LintResult, color: boolean): string[] => [
  formatRange(result),
  paint(SEVERITY_NAMES[result.severity], [SEVERITY_COLORS[result.severity]], color),
  result.code,
  result.message,
  printDotPath(result.path),
  result.documentationUrl ?? "",
]

/**
 * Spectral rewrites the first `<digits><space><digits>` of each table line as a dimmed `<digits>:<digits>` (ESLint's
 * stylish code for its `line column` cells, which Spectral's `line:column` cells never match: it changes digits in
 * messages and paths). Only with `spectralCompat`.
 */
const dimNumbers = (line: string, color: boolean): string =>
  line.replace(/(\d+)\s+(\d+)/u, (_match, first: string, second: string) => paint(`${first}:${second}`, ["dim"], color))

/** `stylish` (Spectral's): a table per source, then a summary; empty when no result has a source. */
export const stylish = (results: readonly LintResult[], options: FormatOptions): string => {
  const color = options.color === true
  const groups = groupBySource(results)
  const text = summary(groups)
  if (text === null) return ""
  let output = "\n"
  for (const group of groups) {
    output += `${paint(group.source, ["underline"], color)}\n`
    const table = textTable(
      group.results.map((result) => stylishRow(result, color)),
      ["c", "r", "l", "l", "l", "l"],
    )
    const lines = options.spectralCompat === true ? table.split("\n").map((line) => dimNumbers(line, color)) : [table]
    output += `${lines.join("\n")}\n\n`
  }
  const summaryColor = SEVERITY_COLORS[highestSeverity(results)]
  return output + paint(`\u2716 ${text}\n`, [summaryColor, "bold"], color)
}

/** Spectral's fixed column widths of `pretty`; the message and code columns share what the terminal has left. */
const prettyWidths = (width: number | undefined): readonly [number, number, number, number] => {
  const variable = (width ?? Number.NaN) - 88
  return [10, 13, Math.floor(variable / 3), Math.ceil((variable / 3) * 2)]
}

const LEFT2: Padding = [0, 0, 0, 2]
const TOP1: Padding = [1, 0, 0, 0]

const prettyRow = (result: LintResult, widths: readonly number[], color: boolean): Row => {
  const tint: StyleName = SEVERITY_COLORS[result.severity]
  const [range, severity, code, message] = widths
  return [
    { text: paint(formatRange(result), [tint], color), padding: NO_PADDING, width: range },
    {
      text: paint(SEVERITY_NAMES[result.severity].toUpperCase(), [tint, "inverse"], color),
      padding: LEFT2,
      width: severity,
    },
    { text: paint(result.code, [tint, "bold"], color), padding: LEFT2, width: code },
    { text: paint(result.message, ["gray"], color), padding: LEFT2, width: message },
    { text: paint(printDotPath(result.path), ["cyan"], color), padding: LEFT2 },
    {
      text: paint(result.documentationUrl ?? "", ["gray"], color),
      padding: LEFT2,
      width: result.documentationUrl === undefined || result.documentationUrl === "" ? 0.1 : undefined,
    },
  ]
}

/**
 * Spectral's `pretty`: cliui columns at `options.width` (Spectral reads `process.stdout.columns`; without it the layout
 * is the one Spectral prints when stdout is not a terminal), the count of distinct rule codes and the summary.
 */
export const pretty = (results: readonly LintResult[], options: FormatOptions): string => {
  const color = options.color === true
  const widths = prettyWidths(options.width)
  const groups = groupBySource(results)
  const codes = new Set<string>()
  const rows: Row[] = []
  for (const group of groups) {
    rows.push([{ text: `File:   ${group.source}`, padding: TOP1 }])
    for (const result of group.results) {
      codes.add(result.code)
      rows.push(prettyRow(result, widths, color), EMPTY_ROW)
    }
  }
  rows.push(EMPTY_ROW)
  const text = summary(groups)
  const tint = SEVERITY_COLORS[highestSeverity(results)]
  return (
    `\n${renderRows(rows, options.width || 80)}` +
    paint(`${codes.size} Unique Issue(s)\n`, [tint, "bold"], color) +
    paint(`\u2716${text === null ? "" : ` ${text}`}\n`, [tint, "bold"], color)
  )
}
