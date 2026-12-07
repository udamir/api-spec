import { describe, expect, it } from "vite-plus/test"

import { formatterRequire } from "./oracle.ts"
import { EMPTY_ROW, NO_PADDING, renderRows, type Row } from "../../src/report/layout.ts"

interface Ui {
  div: (...columns: object[]) => void
  toString: () => string
}
const cliui = formatterRequire("cliui") as (options: { width: number; wrap: boolean }) => Ui

const ROWS: Row[] = [
  [{ text: "File:   /a/very/long/path/to/a/file/that/needs/to/wrap/somewhere/api.yaml", padding: [1, 0, 0, 0] }],
  [
    { text: " 3:5", padding: NO_PADDING, width: 10 },
    { text: "ERROR", padding: [0, 0, 0, 2], width: 13 },
    { text: "oas3-schema", padding: [0, 0, 0, 2], width: Number.NaN },
    { text: "Property `foo` is not expected to be here.", padding: [0, 0, 0, 2], width: 0 },
    { text: "paths./pets.get", padding: [0, 0, 0, 2] },
    { text: "", padding: [0, 0, 0, 2], width: 0.1 },
  ],
  EMPTY_ROW,
  [
    { text: "a", padding: [0, 1, 1, 0], width: 3 },
    { text: "two lines of text here", padding: [2, 0, 0, 0], width: 6 },
    { text: "x", padding: NO_PADDING },
  ],
]

describe("renderRows", () => {
  it("matches cliui 7 toString", () => {
    for (const width of [20, 40, 80, 120]) {
      const ui = cliui({ width, wrap: true })
      for (const row of ROWS) ui.div(...row.map((column) => ({ ...column })))
      expect(renderRows(ROWS, width), String(width)).toBe(ui.toString())
    }
  })
})
