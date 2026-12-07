// The part of cliui 7.0.4 that Spectral's pretty formatter uses: `div` rows of columns, wrapped, rendered as text.

import { itemAt } from "@api-spec/lint-core"

import { stringWidth } from "./ansi.ts"
import { wrapAnsi } from "./wrap.ts"

/** Padding as cliui orders it: top, right, bottom, left. */
export type Padding = readonly [number, number, number, number]

export interface Column {
  readonly text: string
  /** A width that is 0 or NaN counts as unset, as in cliui. */
  readonly width?: number | undefined
  /** cliui treats an absent padding as zero padding. */
  readonly padding: Padding
}

export type Row = readonly Column[]

export const NO_PADDING: Padding = [0, 0, 0, 0]

/** `ui.div()` without arguments: an empty line (and an empty row that renders nothing). */
export const EMPTY_ROW: Row = [{ text: "", padding: NO_PADDING }]

const minWidth = (column: Column): number => {
  const [, right, , left] = column.padding
  return 1 + left + right
}

/** cliui `columnWidths` in wrap mode: unset widths share what the set ones leave. */
const columnWidths = (row: Row, total: number): number[] => {
  let unset = row.length
  let remaining = total
  for (const column of row) {
    if (column.width) {
      unset--
      remaining -= column.width
    }
  }
  // Every row the reporters build has an unset column, so `unset` is never 0 here.
  const unsetWidth = Math.floor(remaining / unset)
  return row.map((column) => (column.width ? column.width : Math.max(unsetWidth, minWidth(column))))
}

/** The width of a column without its padding. */
const innerWidth = (column: Column, width: number): number => {
  const [, right, , left] = column.padding
  return width - left - right
}

const blankLines = (count: number): string[] => Array.from({ length: count }, () => "")

/** cliui `rasterize`: the wrapped lines of each column; a line has no entry for the columns after its last one. */
const rasterize = (row: Row, widths: readonly number[]): string[][] => {
  const lines: string[][] = []
  row.forEach((column, c) => {
    const [top, , bottom] = column.padding
    const wrapped = wrapAnsi(column.text, innerWidth(column, itemAt(widths, c))).split("\n")
    ;[...blankLines(top), ...wrapped, ...blankLines(bottom)].forEach((text, r) => {
      const line = lines[r] ?? []
      lines[r] = line
      while (line.length < c) line.push("")
      line.push(text)
    })
  })
  return lines
}

/** `text.replace(/ +$/, "")` without the regex's quadratic backtracking on long runs of inner spaces. */
const trimSpaces = (text: string): string => {
  let end = text.length
  while (end > 0 && text.charCodeAt(end - 1) === 32) end--
  return text.slice(0, end)
}

const renderLine = (row: Row, widths: readonly number[], cells: readonly string[]): string => {
  let out = ""
  cells.forEach((cell, c) => {
    const column = itemAt(row, c)
    const [, right, , left] = column.padding
    const inner = innerWidth(column, itemAt(widths, c))
    const cellWidth = stringWidth(cell)
    out += " ".repeat(left) + cell + (inner > cellWidth ? " ".repeat(inner - cellWidth) : "") + " ".repeat(right)
  })
  return trimSpaces(out)
}

/** cliui `toString()` for `rows` at `total` columns. */
export const renderRows = (rows: readonly Row[], total: number): string => {
  const out: string[] = []
  for (const row of rows) {
    const widths = columnWidths(row, total)
    for (const cells of rasterize(row, widths)) out.push(renderLine(row, widths, cells))
  }
  return out.join("\n")
}
