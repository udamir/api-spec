// The `markdown` format (Spectral's; its padding only with `spectralCompat`).

import { itemAt, printDotPath, type LintResult } from "@api-spec/lint-core"

import { groupBySource } from "./group.ts"
import { documentationLink } from "./rules.ts"
import type { FormatOptions } from "./types.ts"

/** markdown-escape 2.0.0. */
const escapeMarkdown = (text: string): string =>
  text
    .replace(/\*/g, "\\*")
    .replace(/#/g, "\\#")
    .replace(/\//g, "\\/")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/_/g, "\\_")
    .replace(/`/g, "\\`")

/** @stoplight/types `DiagnosticSeverity` member names. */
const SEVERITY_LABELS = ["Error", "Warning", "Information", "Hint"] as const

const HEADERS = ["Code", "Path", "Message", "Severity", "Start", "End", "Source"] as const

const cells = (result: LintResult, source: string, options: FormatOptions): string[] => {
  const link = documentationLink(result.code, options)
  const { start, end } = result.range
  return [
    link === undefined ? result.code : `[${result.code}](${link})`,
    escapeMarkdown(printDotPath(result.path)),
    escapeMarkdown(result.message),
    SEVERITY_LABELS[result.severity],
    `${start.line}:${start.character}`,
    `${end.line}:${end.character}`,
    escapeMarkdown(source),
  ]
}

const pad = (text: string, width: number): string => ` ${text}${" ".repeat(width - text.length)} |`

/**
 * Spectral's `createMdTable`, every cell padded to the width of its column. With `compat`, a cell is padded to the
 * width of the first column of its row that holds the same text (Spectral looks the column up with `indexOf`), so
 * equal `Start` and `End` cells are both padded as `Start`.
 */
const table = (lines: readonly (readonly string[])[], compat: boolean): string => {
  const widths = HEADERS.map((header, i) =>
    lines.reduce((max, line) => Math.max(max, itemAt(line, i).length), header.length),
  )
  const widthOf = (line: readonly string[], cell: string, i: number): number =>
    itemAt(widths, compat ? line.indexOf(cell) : i)
  const row = (line: readonly string[]): string =>
    `|${line.map((cell, i) => pad(cell, widthOf(line, cell, i))).join("")}`
  let out = row(HEADERS)
  out += `\n|${widths.map((width) => ` ${"-".repeat(width)} |`).join("")}`
  for (const line of lines) out += `\n${row(line)}`
  return out
}

/** `markdown` (Spectral's): a table of the results with a source, by source and start line; codes link to the rule docs. */
export const markdown = (results: readonly LintResult[], options: FormatOptions): string => {
  const lines: string[][] = []
  for (const { source, results: list } of groupBySource(results)) {
    const sorted = [...list].sort((a, b) => a.range.start.line - b.range.start.line)
    for (const result of sorted) lines.push(cells(result, source, options))
  }
  return table(lines, options.spectralCompat === true)
}
