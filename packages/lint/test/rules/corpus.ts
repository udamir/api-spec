// Test support for the corpus runs: the reference corpus documents, Spectral 6.17.1 with its own `oas` / `asyncapi`
// rulesets (every rule on) as the oracle, the built-in rulesets (the catalog presets) with every rule on through the
// engine, and the classification of differences by the documented decisions (D-06, D-20).

import { readdirSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { createDeterministicResolver } from "../support/spectral-resolver.ts"
import type { LintResult, Rule, RuleFunction, Ruleset } from "../../src/core/index.ts"
import { lint, type LintStats } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { builtinRulesets, type BuiltinRuleset } from "../../src/rules/index.ts"
import { spectralCore, spectralParsers, spectralRulesets } from "./spectral.ts"

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const FULL = process.env["FAST_LINT_FULL"] === "1"

const SAMPLE = [
  "oas-1forge_com.yaml",
  "oas-azure_com_network.yaml",
  "oas-pandascore_co.yaml",
  "oas-twilio_com_api.json",
  "aas-v2.6.0-social_media_backend_asyncapi.yaml",
  "aas-v3.0.0-streetlights_kafka_asyncapi.yml",
  "multi/oas-twilio_com_api/openapi.yaml",
]

/** The Stripe split takes Spectral minutes (its resolver); it is linted only by name. */
const SLOW = new Set(["multi/oas-stripe_com/openapi.yaml"])

/** The sample by default; every single-file document and split with FAST_LINT_FULL=1. */
export const corpusDocuments = (): string[] => {
  if (!FULL) return SAMPLE
  const single = readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name))
  const multi = readdirSync(join(CORPUS, "multi")).flatMap((dir) =>
    readdirSync(join(CORPUS, "multi", dir))
      .filter((name) => /^openapi\.(ya?ml|json)$/.test(name))
      .map((name) => `multi/${dir}/${name}`),
  )
  return [...single, ...multi].filter((name) => !SLOW.has(name)).sort()
}

export const isAsyncApi = (name: string): boolean => name.includes("aas-")

/** A ruleset with every rule enabled (Spectral's `all` extends mode). */
const allRules = (ruleset: Ruleset): Ruleset => ({
  ...ruleset,
  rules: Object.fromEntries(Object.entries(ruleset.rules).map(([name, rule]) => [name, { ...rule, enabled: true }])),
})

/** A built-in ruleset (the catalog preset). */
const builtin = (name: string): BuiltinRuleset => {
  const ruleset = builtinRulesets[name]
  if (ruleset === undefined) throw new Error(`unknown ruleset ${name}`)
  return ruleset
}

const ALL_OAS = allRules(builtin("spectral:oas"))
const ALL_ASYNCAPI = allRules(builtin("spectral:asyncapi"))

/** The function without `memoKey`: the engine never memoizes it. */
const unmemoized = (fn: RuleFunction): RuleFunction => {
  if (fn.memoKey === undefined) return fn
  const plain: RuleFunction = (input, options, context) => fn(input, options, context)
  Object.defineProperty(plain, "name", { value: fn.name })
  if (fn.validator !== undefined) plain.validator = fn.validator
  return plain
}

const withoutMemo = (ruleset: Ruleset): Ruleset => ({
  ...ruleset,
  rules: Object.fromEntries(
    Object.entries(ruleset.rules).map(([name, rule]): [string, Rule] => [
      name,
      rule.type === "spectral"
        ? // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`
          { ...rule, then: rule.then.map((then) => ({ ...then, function: unmemoized(then.function) })) }
        : rule,
    ]),
  ),
})

const NO_MEMO_OAS = withoutMemo(ALL_OAS)
const NO_MEMO_ASYNCAPI = withoutMemo(ALL_ASYNCAPI)

export const builtinFor = (name: string, memo = true): Ruleset =>
  isAsyncApi(name) ? (memo ? ALL_ASYNCAPI : NO_MEMO_ASYNCAPI) : memo ? ALL_OAS : NO_MEMO_OAS

/** The comparable part of a result (Spectral's `IRuleResult`). */
export interface Comparable {
  code: string
  message: string
  path: (string | number)[]
  severity: number
  source: string | undefined
  range: string
}

export const comparable = (result: {
  code: string | number
  message: string
  path: readonly (string | number)[]
  severity: number
  source?: string | undefined
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
}): Comparable => ({
  code: String(result.code),
  message: result.message,
  path: [...result.path],
  severity: result.severity,
  source: result.source,
  range: `${result.range.start.line}:${result.range.start.character}-${result.range.end.line}:${result.range.end.character}`,
})

const spectralRulesetsByFamily = new Map<string, unknown>()

/** Spectral 6.17.1 with its own ruleset (every rule on), its file and HTTP resolver and its `Yaml` parser. */
export const spectralRun = async (name: string, text: string, source: string): Promise<Comparable[]> => {
  const family = isAsyncApi(name) ? "asyncapi" : "oas"
  let ruleset = spectralRulesetsByFamily.get(family)
  if (ruleset === undefined) {
    ruleset = new spectralCore.Ruleset({ extends: [[spectralRulesets[family], "all"]] })
    spectralRulesetsByFamily.set(family, ruleset)
  }
  const spectral = new spectralCore.Spectral({ resolver: createDeterministicResolver() })
  spectral.setRuleset(ruleset)
  const results: LintResult[] = await spectral.run(new spectralCore.Document(text, spectralParsers.Yaml, source))
  return results.map(comparable)
}

const readText = (uri: string): Promise<string> => readFile(uri, "utf8")

/** Parses, bundles and lints a corpus document with a built-in ruleset as fast-lint's library will. */
export const engineRun = async (
  ruleset: Ruleset,
  text: string,
  source: string,
  stats?: LintStats,
): Promise<Comparable[]> => {
  const bundled = await bundle(parseDocument(text, source), {
    readFile: readText,
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  return (await lint(bundled, ruleset, stats === undefined ? {} : { stats })).map(comparable)
}

export const resultKey = (result: Comparable): string => JSON.stringify(result)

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

export interface Outcome {
  readonly results: number
  readonly unexplained: string[]
  readonly d06: number
  readonly d20: number
  readonly sameOrder: boolean
}

/** Differences between Spectral's and fast-lint's results, those explained by D-06 and D-20 counted apart. */
export const classify = (expected: readonly Comparable[], actual: readonly Comparable[]): Outcome => {
  const expectedKeys = new Set(expected.map(resultKey))
  const actualKeys = new Set(actual.map(resultKey))
  const missing = expected.filter((result) => !actualKeys.has(resultKey(result)))
  const extra = actual.filter((result) => !expectedKeys.has(resultKey(result)))
  const refusedPaths = new Set(extra.filter(isPolicyRefusal).map((result) => resultKey({ ...result, message: "" })))
  const missingByPolicy = missing.filter(
    (result) => result.code === "invalid-ref" && refusedPaths.has(resultKey({ ...result, message: "" })),
  )
  const truncated = missing.filter((result) => !missingByPolicy.includes(result) && isTruncated(result, actual))
  const extraByPolicy = extra.filter(isPolicyRefusal)
  const unexplained = [
    ...missing
      .filter((result) => !missingByPolicy.includes(result) && !truncated.includes(result))
      .map((result) => `- ${resultKey(result)}`),
    ...extra.filter((result) => !extraByPolicy.includes(result)).map((result) => `+ ${resultKey(result)}`),
  ]
  return {
    results: expected.length,
    unexplained,
    d06: missingByPolicy.length + extraByPolicy.length,
    d20: truncated.length,
    sameOrder:
      missing.length === 0 &&
      extra.length === 0 &&
      expected.every((result, i) => resultKey(result) === resultKey(actual[i] as Comparable)),
  }
}
