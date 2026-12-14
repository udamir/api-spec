// The differential gate over the corpora: every YAML and JSON file of the reference corpus and of the vendors' test
// corpus (the YAML test suite included) gives yaml-ast-parser's syntax tree and errors, and the oracle's data,
// diagnostics and locations (every path with FAST_LINT_FULL=1, else the first 300 per file).

import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { firstDifference, newOutcome, oldOutcome } from "./ast-oracle.ts"
import { CORPUS, listFiles, TEST_CORPUS } from "./corpora.ts"
import { compareParse } from "./differential.ts"

const FULL = process.env["FAST_LINT_FULL"] === "1"

const differences = (dir: string): string[] => {
  const out: string[] = []
  for (const file of listFiles(dir)) {
    const text = readFileSync(file, "utf8")
    const tree = firstDifference(oldOutcome(text), newOutcome(text))
    const parsed = tree === undefined ? compareParse(text, FULL ? Infinity : 300) : []
    if (tree !== undefined || parsed.length > 0) out.push(`${file}: ${tree ?? parsed.join("; ")}`)
  }
  return out
}

describe.skipIf(!existsSync(CORPUS))("the reference corpus", () => {
  it("parses every file as yaml-ast-parser and the oracle do", () => {
    expect(differences(CORPUS)).toEqual([])
  })
})

describe.skipIf(!existsSync(TEST_CORPUS))("the vendors' test corpus", () => {
  it("parses every file as yaml-ast-parser and the oracle do", () => {
    expect(differences(TEST_CORPUS)).toEqual([])
  })
})
