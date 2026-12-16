// The event parser never throws anything but a `YamlSyntaxError` and never produces a malformed event stream, on
// generated, mutated and random inputs (30,000 here; 300,000 with ASPEC_LINT_FULL=1).

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { fuzz, seedTexts } from "./fuzz.ts"

const ITERATIONS = process.env["ASPEC_LINT_FULL"] === "1" ? 300_000 : 30_000

describe.skipIf(!existsSync(YAML_TEST_SUITE))("event parser fuzz", () => {
  it(`${ITERATIONS} inputs: syntax errors or well-formed events only`, () => {
    expect(fuzz(ITERATIONS, 1, seedTexts())).toEqual([])
  })
})
