// Differential test on the corpus: Spectral 6.17.1 with `spectral:oas` / `spectral:asyncapi` (every rule enabled)
// against the engine running the same rules and functions on fast-lint's parse and bundle. A subset by default;
// FAST_LINT_FULL=1 checks every document of FAST_LINT_CORPUS and the multi-file splits.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { type Comparable, engineRun, spectralRun, SpectralRuleset, type SpectralRulesetInstance } from "./spectral.ts"

const require = createRequire(import.meta.url)
const { oas, asyncapi } = require("@stoplight/spectral-rulesets") as Record<string, unknown>

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"

const SUBSET = [
  "oas-1forge_com.yaml",
  "oas-azure_com_network.yaml",
  "oas-pandascore_co.yaml",
  "oas-twilio_com_api.json",
  "aas-v2.6.0-social_media_backend_asyncapi.yaml",
  "aas-v3.0.0-streetlights_kafka_asyncapi.yml",
  "multi/oas-twilio_com_api/openapi.yaml",
]

/** The Stripe split takes Spectral minutes (its resolver); it runs only when asked for by name. */
const SLOW = new Set(["multi/oas-stripe_com/openapi.yaml"])

const documents = (): string[] => {
  if (!FULL) return SUBSET
  const single = readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name))
  const multi = readdirSync(join(CORPUS, "multi")).flatMap((dir) =>
    readdirSync(join(CORPUS, "multi", dir))
      .filter((name) => /^openapi\.(ya?ml|json)$/.test(name))
      .map((name) => `multi/${dir}/${name}`),
  )
  return [...single, ...multi].filter((name) => !SLOW.has(name)).sort()
}

const rulesets = new Map<string, SpectralRulesetInstance>()
const rulesetFor = (name: string): SpectralRulesetInstance => {
  const family = name.includes("aas-") ? "asyncapi" : "oas"
  let ruleset = rulesets.get(family)
  if (ruleset === undefined) {
    ruleset = new SpectralRuleset({ extends: [[family === "oas" ? oas : asyncapi, "all"]] })
    rulesets.set(family, ruleset)
  }
  return ruleset
}

const key = (result: Comparable): string => JSON.stringify(result)

const isPrefix = (prefix: readonly unknown[], path: readonly unknown[]): boolean =>
  prefix.length < path.length && prefix.every((segment, i) => String(segment) === String(path[i]))

/** D-06: references refused by the resolver's access policy (Spectral reads any file and fetches any URL). */
const isPolicyRefusal = (result: Comparable): boolean =>
  result.code === "invalid-ref" && /is outside the root|is not allowed|unsupported scheme/.test(result.message)

/** D-20: Spectral drops the tail of a path at a key with URI-special characters; the engine maps the exact node. */
const isTruncated = (result: Comparable, actual: readonly Comparable[]): boolean =>
  actual.some(
    (exact) =>
      exact.code === result.code &&
      exact.message === result.message &&
      exact.source === result.source &&
      isPrefix(result.path, exact.path) &&
      exact.path.slice(result.path.length).some((segment) => /[^\w.~-]/.test(String(segment))),
  )

interface Outcome {
  readonly results: number
  readonly unexplained: string[]
  readonly explained: number
  readonly sameOrder: boolean
}

const classify = (expected: Comparable[], actual: Comparable[]): Outcome => {
  const expectedKeys = new Set(expected.map(key))
  const actualKeys = new Set(actual.map(key))
  const missing = expected.filter((result) => !actualKeys.has(key(result)))
  const extra = actual.filter((result) => !expectedKeys.has(key(result)))
  const refusedPaths = new Set(extra.filter(isPolicyRefusal).map((result) => key({ ...result, message: "" })))
  const unexplained = [
    ...missing
      .filter((result) => !(result.code === "invalid-ref" && refusedPaths.has(key({ ...result, message: "" }))))
      .filter((result) => !isTruncated(result, actual))
      .map((result) => `- ${key(result)}`),
    ...extra.filter((result) => !isPolicyRefusal(result)).map((result) => `+ ${key(result)}`),
  ]
  const sameOrder =
    missing.length === 0 &&
    extra.length === 0 &&
    expected.every((result, i) => key(result) === key(actual[i] as Comparable))
  return {
    results: expected.length,
    unexplained,
    explained: missing.length + extra.length - unexplained.length,
    sameOrder,
  }
}

describe.skipIf(!existsSync(CORPUS))("engine vs Spectral on the corpus", () => {
  const totals = { documents: 0, results: 0, explained: 0, identical: 0 }

  for (const name of documents()) {
    it(name, async () => {
      const source = join(CORPUS, name)
      const text = readFileSync(source, "utf8")
      const ruleset = rulesetFor(name)
      const outcome = classify(await spectralRun(ruleset, text, source), await engineRun(ruleset, text, source))
      totals.documents++
      totals.results += outcome.results
      totals.explained += outcome.explained
      if (outcome.sameOrder) totals.identical++
      expect(outcome.unexplained).toEqual([])
    })
  }

  it("summary", () => {
    console.log(
      `corpus: ${totals.documents} documents, ${totals.results} Spectral results, ${totals.identical} identical in order, ${totals.explained} differences explained by D-06/D-20`,
    )
    expect(totals.documents).toBeGreaterThan(0)
  })
})
