// `parseDocument` on generated and mutated inputs (20,000 here; 200,000 with ASPEC_LINT_FULL=1) under every option
// set: it never throws; every span lies in the text with lines and columns from 1; without errors its data equals
// `parse`'s and every member and item is located; `Object.prototype` stays clean.

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { parseDocument, type DocumentOptions, type YamlDocument } from "../../src/document/index.ts"
import { parse } from "../../src/parse/index.ts"
import type { Span } from "../../src/scanner/input/syntax-error.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { generated, mutated, random } from "../fuzz-inputs.ts"
import { seedTexts } from "../scanner/fuzz.ts"
import { firstDifference } from "../parse/differential.ts"

const ITERATIONS = process.env["ASPEC_LINT_FULL"] === "1" ? 200_000 : 20_000

const OPTIONS: readonly DocumentOptions[] = [
  { comments: true },
  { merge: true, duplicateKeys: "last", comments: true },
  { jsonModel: true, duplicateKeys: "first", comments: true },
  { schema: "yaml-1.1", duplicateKeys: "first" },
]

const valid = (span: Span, text: string): boolean =>
  span.start >= 0 && span.start <= span.end && span.end <= text.length && span.line >= 1 && span.column >= 1

/** Every path of the data (shared objects once), without recursion. */
const paths = (data: unknown): (string | number)[][] => {
  const out: (string | number)[][] = []
  const seen = new Set<object>()
  const stack: [unknown, (string | number)[]][] = [[data, []]]
  for (let entry = stack.pop(); entry !== undefined && out.length < 2000; entry = stack.pop()) {
    const [value, path] = entry
    if (typeof value !== "object" || value === null || seen.has(value)) continue
    seen.add(value)
    for (const key of Array.isArray(value) ? value.keys() : Object.keys(value)) {
      out.push([...path, key])
      stack.push([Reflect.get(value, key), [...path, key]])
    }
  }
  return out
}

const problems = (document: YamlDocument, text: string, options: DocumentOptions): string | undefined => {
  for (const issue of [...document.errors, ...document.warnings]) {
    if (!valid(issue.span, text) || !(issue.related ?? []).every((span) => valid(span, text)))
      return `bad span ${issue.code}`
  }
  if (document.errors.length > 0 || options.jsonModel === true) return undefined
  const difference = firstDifference(document.data, parse(text, options))
  if (difference !== undefined) return `data differs from parse at ${difference}`
  // merged members have no span of their own: merge keys are on with YAML 1.1 (the option or `%YAML 1.1`)
  if (options.merge ?? (options.schema === "yaml-1.1" || /^%YAML 1\.[01]/m.test(text))) return undefined
  const missing = paths(document.data).find((path) => document.locate(path) === undefined)
  return missing === undefined ? undefined : `no span at ${missing.join("/")}`
}

describe.skipIf(!existsSync(YAML_TEST_SUITE))("parseDocument fuzz", () => {
  it(`${ITERATIONS} inputs: never throws, valid spans, the data of parse, Object.prototype clean`, () => {
    const seeds = seedTexts()
    const next = random(11)
    const failures: string[] = []
    for (let i = 0; i < ITERATIONS && failures.length < 10; i++) {
      const text = next() < 0.5 ? generated(next) : mutated(next, seeds[Math.floor(next() * seeds.length)] ?? "")
      const options = OPTIONS[i % OPTIONS.length] ?? {}
      try {
        const problem = problems(parseDocument(text, options), text, options)
        if (problem !== undefined) failures.push(`${JSON.stringify(text)} ${JSON.stringify(options)}: ${problem}`)
      } catch (error) {
        failures.push(`${JSON.stringify(text)} ${JSON.stringify(options)}: threw ${String(error)}`)
      }
    }
    expect(failures).toEqual([])
    expect(Object.keys(Object.prototype)).toEqual([])
  })
})
