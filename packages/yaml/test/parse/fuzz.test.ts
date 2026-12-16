// `parse` on generated and mutated inputs (30,000 here; 300,000 with ASPEC_LINT_FULL=1) under every option set: it
// returns data or throws a `YamlSyntaxError` with a valid span, never anything else; `Object.prototype` stays clean;
// one document read alone equals the same document read with `all: true`.

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { parse, type ParseOptions } from "../../src/parse/index.ts"
import { YamlSyntaxError } from "../../src/scanner/input/syntax-error.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { generated, mutated, random } from "../fuzz-inputs.ts"
import { seedTexts } from "../scanner/fuzz.ts"
import { firstDifference } from "./differential.ts"

const ITERATIONS = process.env["ASPEC_LINT_FULL"] === "1" ? 300_000 : 30_000

const OPTIONS: readonly ParseOptions[] = [
  {},
  { merge: true },
  { schema: "yaml-1.1", duplicateKeys: "first" },
  { schema: "core", merge: true, duplicateKeys: "last" },
]

/** What is wrong with `parse` on `text`, or undefined. */
const check = (text: string, options: ParseOptions): string | undefined => {
  let all: unknown[]
  try {
    all = parse(text, { ...options, all: true })
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) return `threw ${String(error)}`
    const { span } = error
    return span.start >= 0 && span.end <= text.length && span.line >= 1 && span.column >= 1 ? undefined : "bad span"
  }
  if (all.length !== 1) return undefined
  const one = parse(text, options)
  const difference = firstDifference(one, all[0])
  return difference === undefined ? undefined : `one document read alone differs at ${difference}`
}

describe.skipIf(!existsSync(YAML_TEST_SUITE))("parse fuzz", () => {
  it(`${ITERATIONS} inputs: data or a YamlSyntaxError, Object.prototype clean`, () => {
    const seeds = seedTexts()
    const next = random(7)
    const failures: string[] = []
    for (let i = 0; i < ITERATIONS && failures.length < 10; i++) {
      const text = next() < 0.5 ? generated(next) : mutated(next, seeds[Math.floor(next() * seeds.length)] ?? "")
      const problem = check(text, OPTIONS[i % OPTIONS.length] ?? {})
      if (problem !== undefined) failures.push(`${JSON.stringify(text)}: ${problem}`)
    }
    expect(failures).toEqual([])
    expect(Object.keys(Object.prototype)).toEqual([])
  })
})
