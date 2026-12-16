// The data differential of `parse` against yaml 2.9.1 (YAML 1.2 core, its default) on the corpora's YAML files: the
// data is equal, or the difference is one of the listed ones with its cause. The reference corpus always; the vendors'
// test corpus (the YAML test suite included) with ASPEC_LINT_FULL=1.

import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { CORPUS, listFiles, TEST_CORPUS } from "../corpora.ts"
import { compare, READERS } from "./differential.ts"

const FULL = process.env["ASPEC_LINT_FULL"] === "1"

/** The listed differences: a test of the file and the difference, and the cause. */
const KNOWN: readonly { readonly test: (file: string, difference: string) => boolean; readonly cause: string }[] = [
  {
    test: (_, difference) => difference.startsWith("we throw: a collection as a mapping key needs `maps: true`"),
    cause: "a collection as a key: `parse` throws `complex-key` without `maps`, yaml makes the key a YAML text",
  },
  {
    test: (file, difference) =>
      /\/(2XXW|J7PZ|565N|spec-example-2-2[56]-|construct-binary)/.test(file) && !difference.startsWith("we"),
    cause: "!!set, !!omap, !!binary: yaml builds a Set, a Map, a Uint8Array; `parse` keeps their content as written",
  },
  {
    test: (file, difference) => /\/(SF5V|duplicate-yaml-directive)\//.test(file) && difference.includes("second %YAML"),
    cause: "two %YAML directives: an error in YAML 1.2 (the suite's SF5V); yaml accepts them",
  },
  {
    test: (_, difference) => difference.startsWith("they throw: Flow map in block collection must be sufficiently"),
    cause:
      "a flow collection closed on a line below its block's indentation: an error in YAML 1.2 that `parse` accepts " +
      "as js-yaml and libyaml do (yaml accepts it only at the block's indentation)",
  },
  {
    test: (_, difference) => difference.startsWith("they throw: All mapping items must start at the same column"),
    cause: "a byte order mark before an indented mapping: valid YAML; yaml counts the mark as a column",
  },
]

const unexplained = (dir: string): string[] => {
  const { ours, theirs } = READERS["yaml"] as (typeof READERS)[string]
  const out: string[] = []
  for (const file of listFiles(dir)) {
    if (!/\.ya?ml$/.test(file)) continue
    const difference = compare(ours, theirs, readFileSync(file, "utf8"))
    if (difference !== undefined && !KNOWN.some((known) => known.test(file, difference)))
      out.push(`${file}: ${difference}`)
  }
  return out
}

describe.skipIf(!existsSync(CORPUS))("data differential against yaml 2.9.1", () => {
  it("the reference corpus", () => {
    expect(unexplained(CORPUS)).toEqual([])
  })

  it.skipIf(!FULL || !existsSync(TEST_CORPUS))("the vendors' test corpus", () => {
    expect(unexplained(TEST_CORPUS)).toEqual([])
  })
})
