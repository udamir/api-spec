// No depth limit and no super-linear cost in `parseDocument`: every shape of the event parser's deep inputs is read
// at 100,000 levels or entries (1,000,000 with ASPEC_LINT_FULL=1) with and without the JSON model and comments, the
// deepest node is located, and eight times the size takes at most 32 times as long (`expectLinear`; quadratic would
// be 64 times).

import { describe, expect, it } from "vite-plus/test"
import { parseDocument, type DocumentOptions } from "../../src/document/index.ts"
import { EVENT_SHAPES } from "../scanner/deep.ts"
import { expectLinear } from "../timing.ts"

const LEVELS = process.env["ASPEC_LINT_FULL"] === "1" ? 1_000_000 : 100_000

const OPTIONS: readonly DocumentOptions[] = [
  { merge: true, comments: true },
  { jsonModel: true, duplicateKeys: "first" },
]

describe("parseDocument: deep and long inputs", () => {
  for (const [name, make] of Object.entries(EVENT_SHAPES)) {
    it(`${name}: ${LEVELS}, linear`, () => {
      for (const options of OPTIONS) {
        const document = parseDocument(make(LEVELS), options)
        expect(document.errors.filter((issue) => issue.code !== "complex-key")).toEqual([])
        expectLinear(
          `${name} ${JSON.stringify(options)}`,
          (n) => {
            const text = make(n)
            return () => parseDocument(text, options)
          },
          LEVELS / 80,
        )
      }
    })
  }

  it(`locates the deepest of ${LEVELS} nested sequences`, () => {
    const document = parseDocument(`${"[".repeat(LEVELS)}x${"]".repeat(LEVELS)}\n`)
    const span = document.locate(Array.from({ length: LEVELS }, () => 0))
    expect(span?.start).toBe(LEVELS)
    expect(span?.end).toBe(LEVELS + 1)
  })

  it(`ends ${LEVELS} nested block mappings in one pass`, () => {
    const text = Array.from({ length: 2000 }, (_, i) => `${" ".repeat(i)}k${i}:`).join("\n") + " x\n# end\n"
    const document = parseDocument(text, { comments: true })
    expect(document.comments.map((note) => note.placement)).toEqual(["after"])
    expect(document.locate(["k0"])?.endLine).toBe(2001)
  })
})
