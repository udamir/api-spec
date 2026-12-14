// The YAML test suite: this parser's tree, errors and data equal yaml-ast-parser's and the oracle's on every case
// (the corpus test covers it too), and its conformance score is the same: the same cases pass and fail.

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { parse } from "../../../src/parse/spectral-yaml/document.ts"
import { YAML_TEST_SUITE } from "./corpora.ts"
import { legacyParse } from "./legacy/parse.ts"
import { score, suiteCases } from "./yaml-suite.ts"

const run = (parser: typeof parse | typeof legacyParse) => (text: string) => {
  const parsed = parser(text)
  return {
    data: parsed.data,
    error: parsed.errors.some((error) => !error.isWarning) || parsed.diagnostics.some((d) => d.severity === 0),
  }
}

describe.skipIf(!existsSync(YAML_TEST_SUITE))("YAML test suite", () => {
  it("passes and fails the cases yaml-ast-parser passes and fails", () => {
    const cases = suiteCases()
    const ours = score(cases, run(parse))
    const theirs = score(cases, run(legacyParse))
    expect(ours).toEqual(theirs)
    // oxlint-disable-next-line no-console -- the score is reported
    console.log(
      `YAML test suite (${cases.length} cases): valid ${ours.validPassed}/${ours.valid}, invalid ${ours.invalidPassed}/${ours.invalid}, ${ours.threw} threw`,
    )
  })
})
