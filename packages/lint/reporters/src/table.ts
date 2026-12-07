// text-table 0.2.0 as Spectral's stylish formatter calls it: two-space separator, ANSI-free lengths.

import { itemAt } from "@api-spec/lint-core"

import { stripAnsi } from "./ansi.ts"

export type Align = "l" | "r" | "c"

const visibleLength = (text: string): number => stripAnsi(text).length

const alignCell = (cell: string, size: number, align: Align): string => {
  const n = size - visibleLength(cell)
  if (align === "r") return " ".repeat(n) + cell
  if (align === "c") return " ".repeat(Math.ceil(n / 2)) + cell + " ".repeat(Math.floor(n / 2))
  return cell + " ".repeat(n)
}

/**
 * Columns padded to their widest cell; each row loses its trailing white space (`trimEnd` trims what text-table's
 * `/\s+$/` does). `align` has one entry per column.
 */
export const textTable = (rows: readonly (readonly string[])[], align: readonly Align[]): string => {
  const sizes: number[] = []
  for (const row of rows) row.forEach((cell, i) => (sizes[i] = Math.max(sizes[i] ?? 0, visibleLength(cell))))
  return rows
    .map((row) =>
      row
        .map((cell, i) => alignCell(cell, itemAt(sizes, i), itemAt(align, i)))
        .join("  ")
        .trimEnd(),
    )
    .join("\n")
}
