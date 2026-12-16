// `stylish`: the default text layout. Results grouped by source (a header line per source), one row per result with
// aligned columns (position, severity, the tool when any result has one, rule, message), a blank line between sources
// and a summary line. Continuation lines of a multi-line message start at the message column. Column widths count
// display cells, so wide and combining characters align.

import { styleText } from "node:util"
import { displayWidth } from "./lazy.ts"
import type { LintResult } from "../core/index.ts"
import { groupBySource, highestSeverity, messageLines, SEVERITY_NAMES, summary } from "./group.ts"
import { displayPath, NO_SOURCE, position } from "./location.ts"
import type { FormatOptions } from "./types.ts"

type Style = Parameters<typeof styleText>[0]

const SEVERITY_STYLES = ["red", "yellow", "blue", "gray"] as const satisfies readonly Style[]

const INDENT = "  "
const GAP = "  "

/** A cell before the message: its plain text and the style it is painted with. */
interface Cell {
  readonly text: string
  readonly style: Style
}

export const stylish = (results: readonly LintResult[], options: FormatOptions): string => {
  if (results.length === 0) return ""
  const paint = (text: string, style: Style): string =>
    options.color === true && text !== "" ? styleText(style, text, { validateStream: false }) : text
  const withTool = results.some((result) => result.tool !== undefined)
  const cellsOf = (result: LintResult): Cell[] => [
    { text: position(result), style: "dim" },
    { text: SEVERITY_NAMES[result.severity], style: SEVERITY_STYLES[result.severity] },
    ...(withTool ? [{ text: result.tool ?? "", style: "dim" as const }] : []),
    { text: result.code, style: "dim" },
  ]
  const widths: number[] = []
  for (const result of results) {
    cellsOf(result).forEach((cell, column) => {
      widths[column] = Math.max(widths[column] ?? 0, displayWidth(cell.text))
    })
  }
  const messageColumn = widths.reduce((sum, width) => sum + width + GAP.length, INDENT.length)
  const rowLines = (result: LintResult): string[] => {
    const cells = cellsOf(result).map(
      (cell, column) => paint(cell.text, cell.style) + " ".repeat(Number(widths[column]) - displayWidth(cell.text)),
    )
    const [first, ...rest] = messageLines(result.message)
    return [
      `${INDENT}${cells.join(GAP)}${GAP}${first}`.trimEnd(),
      ...rest.map((line) => `${" ".repeat(messageColumn)}${line}`.trimEnd()),
    ]
  }
  const lines: string[] = []
  for (const group of groupBySource(results)) {
    if (lines.length > 0) lines.push("")
    lines.push(paint(group.source === undefined ? NO_SOURCE : displayPath(group.source, options.cwd), "underline"))
    for (const result of group.results) lines.push(...rowLines(result))
  }
  lines.push("", paint(`✖ ${summary(results)}`, ["bold", SEVERITY_STYLES[highestSeverity(results)]]))
  return `${lines.join("\n")}\n`
}
