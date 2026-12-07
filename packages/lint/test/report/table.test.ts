import { describe, expect, it } from "vite-plus/test"

import { formatterRequire, libRequire } from "./oracle.ts"
import { textTable, type Align } from "../../src/report/table.ts"

const tableOracle = formatterRequire("text-table") as (
  rows: string[][],
  options: { align: Align[]; stringLength: (text: string) => number },
) => string
const stripAnsi = libRequire("strip-ansi") as (text: string) => string

describe("textTable", () => {
  it("matches text-table with Spectral's options", () => {
    const rows = [
      [" 1:1", "error", "a", "message", "path", ""],
      [" 100:12", "\u001B[33mwarning\u001B[39m", "longer-code", "m", "", "https://x"],
      [" 3:4", "hint", "", "trailing   ", "p", ""],
      [" 22:333", "information", "c", "x\ny", "q", " "],
    ]
    const align: Align[] = ["c", "r", "l", "l", "l", "l"]
    expect(textTable(rows, align)).toBe(tableOracle(rows, { align, stringLength: (text) => stripAnsi(text).length }))
    expect(textTable([], align)).toBe("")
  })
})
