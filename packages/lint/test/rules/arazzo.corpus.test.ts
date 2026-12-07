// `spectral:arazzo` (every rule on) through the engine on the Arazzo documents of the third-party test corpus
// (`FAST_LINT_TEST_CORPUS`: the OAI Arazzo examples, Redocly CLI's and vacuum's Arazzo fixtures, OpenLint's detection
// case), against Spectral 6.17.1 with its own `arazzo` ruleset run in the test: identical results, in the same order.
// A document on which Spectral's lint throws (one of its functions crashes) must give a `rule-error` result (D-07).

import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { createDeterministicResolver } from "../support/spectral-resolver.ts"
import type { Ruleset } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { builtinRulesets } from "../../src/rules/index.ts"
import { type Comparable, engineRun } from "./corpus.ts"
import { spectralCore, spectralParsers, spectralRulesets } from "./spectral.ts"

const CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(import.meta.dirname, "../../../../../fast-linter-test-corpus")

const DOCUMENTS = [
  "arazzo-examples/examples/1.0.0/bnpl-arazzo.yaml",
  "arazzo-examples/examples/1.0.0/ExtendedParametersExample.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/FAPI-PAR.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/LoginAndRetrievePets.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/oauth.arazzo.yaml",
  "arazzo-examples/examples/1.0.0/pet-coupons.arazzo.yaml",
  "openlint-spec/v1/conformance/formats/detect-arazzo/document.yaml",
  "redocly-cli/packages/core/src/__tests__/fixtures/sibling-refs/arazzo.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-malformed-source-descriptions/cafe-workflows.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-not-valid-test-description/museum.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-type-extensions-with-plugin/museum.yaml",
  "redocly-cli/tests/e2e/lint/arazzo-valid-test-description/museum.yaml",
  "vacuum/model/test_files/arazzo/workflow.yaml",
]

const ALL: Ruleset = (() => {
  const ruleset = builtinRulesets["spectral:arazzo"]
  if (ruleset === undefined) throw new Error("spectral:arazzo")
  const rules = Object.fromEntries(
    Object.entries(ruleset.rules).map(([name, rule]) => [name, { ...rule, enabled: true }]),
  )
  return { ...ruleset, rules }
})()

interface SpectralResult {
  readonly code: string | number
  readonly message: string
  readonly path: readonly (string | number)[]
  readonly severity: number
  readonly source?: string
  readonly range: { start: { line: number; character: number }; end: { line: number; character: number } }
}

const comparable = (result: SpectralResult): Comparable => ({
  code: String(result.code),
  message: result.message,
  path: [...result.path],
  severity: result.severity,
  source: result.source,
  range: `${result.range.start.line}:${result.range.start.character}-${result.range.end.line}:${result.range.end.character}`,
})

/** The function Spectral's lint names in the error it throws (nimma wraps it in an AggregateError). */
const thrownBy = (error: unknown): string => {
  const causes: unknown[] = error instanceof AggregateError ? error.errors : [error]
  const text = causes.map((cause) => (cause instanceof Error ? cause.message : String(cause))).join("\n")
  return /Function \\?"(\w+)\\?" threw an exception/.exec(text)?.[1] ?? text
}

/** Spectral 6.17.1 with its `arazzo` ruleset (every rule on but `off`); the function that throws, if one does. */
const spectralRun = async (
  text: string,
  source: string,
  off: readonly string[],
): Promise<{ readonly results: Comparable[] } | { readonly thrownBy: string }> => {
  const spectral = new spectralCore.Spectral({ resolver: createDeterministicResolver() })
  const rules = Object.fromEntries(off.map((rule) => [rule, "off"]))
  spectral.setRuleset(new spectralCore.Ruleset({ extends: [[spectralRulesets.arazzo, "all"]], rules }))
  try {
    const results: SpectralResult[] = await spectral.run(new spectralCore.Document(text, spectralParsers.Yaml, source))
    return { results: results.map(comparable) }
  } catch (error) {
    return { thrownBy: thrownBy(error) }
  }
}

/** The rule of `spectral:arazzo` whose function is `name`. */
const ruleUsing = (name: string): string =>
  Object.values(ALL.rules).find(
    (rule) => rule.type === "spectral" && rule.then.some((then) => then.functionName === name),
  )?.name ?? name

describe.skipIf(!existsSync(CORPUS))("spectral:arazzo vs Spectral 6.17.1 on the corpus's Arazzo documents", () => {
  const totals = { documents: 0, results: 0, identical: 0, ruleErrors: 0 }

  it.each(DOCUMENTS)("%s", async (name) => {
    const source = join(CORPUS, name)
    const text = readFileSync(source, "utf8")
    const actual = await engineRun(ALL, text, source)
    // Spectral's lint throws at the first function that throws: turn its rule off and lint again, until none throws.
    const throwing: string[] = []
    let expected = await spectralRun(text, source, throwing)
    while ("thrownBy" in expected) {
      throwing.push(ruleUsing(expected.thrownBy))
      expected = await spectralRun(text, source, throwing)
    }
    totals.documents++
    totals.results += expected.results.length
    // D-07: one rule error per rule whose function throws; the other results are Spectral's without those rules.
    const errors = actual.filter((result) => result.code === "rule-error").map((result) => result.message)
    const failing = errors.map((message) => /^Rule "([^"]+)"/.exec(message)?.[1])
    expect(failing).toHaveLength(throwing.length)
    expect(new Set(failing)).toEqual(new Set(throwing))
    expect(errors.every((message) => message.includes("threw an exception"))).toBe(true)
    totals.ruleErrors += errors.length
    expect(actual.filter((result) => result.code !== "rule-error")).toEqual(expected.results)
    if (throwing.length === 0) totals.identical++
  })

  it("summary", () => {
    console.log(`arazzo corpus: ${JSON.stringify(totals)}`)
    expect(totals.documents).toBe(DOCUMENTS.length)
  })
})
