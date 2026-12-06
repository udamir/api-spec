// The differential fuzz as a gate: generated and mutated YAML gives yaml-ast-parser's tree and errors and the
// oracle's parse (2,000 inputs per seed; 50,000 with FAST_LINT_FULL=1).

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { YAML_TEST_SUITE } from "./corpora.ts"
import { fuzz, seedTexts } from "./fuzz.ts"

const ITERATIONS = process.env["FAST_LINT_FULL"] === "1" ? 50_000 : 2_000

describe.skipIf(!existsSync(YAML_TEST_SUITE))("differential fuzz", () => {
  const seeds = existsSync(YAML_TEST_SUITE) ? seedTexts() : []
  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: no difference`, () => {
      expect(fuzz(ITERATIONS, seed, seeds).differences).toEqual([])
    })
  }
})
