// Corpus differential of the C4c rules. Redocly profile against Redocly CLI 2.87.0 (rule, file, pointer, message;
// Redocly's repeats of one problem with another `from` counted once), and the native profile against Spectral 6.17.1's
// rules where Spectral has the check (rule, file, closest existing pointer: messages differ by design). A sample by
// default, every corpus document with FAST_LINT_FULL=1; the per-rule tables are printed.

import { describe, expect, it } from "vite-plus/test"
import type { LintResult, Ruleset } from "@fast-lint/core"
import { asyncApiRuleset, oasRuleset } from "../../src/index.ts"
import { CORPUS, corpusDocuments } from "../corpus.ts"
import {
  closest,
  compiled,
  differences,
  fromResult,
  hasRedocly,
  lintFile,
  runRedocly,
  type Problem,
} from "./support.ts"

const REDOCLY_RULES = {
  "no-enum-type-mismatch": "error",
  "no-duplicated-enum-values": "error",
  "no-schema-type-mismatch": "error",
  "no-required-schema-properties-undefined": "error",
  "no-mixed-number-range-constraints": "error",
  "nullable-type-sibling": "error",
  "required-string-property-missing-min-length": "error",
  "scalar-property-missing-example": "error",
  "no-illogical-composition-keywords": "error",
  "no-example-value-and-externalValue": "error",
  "no-invalid-schema-examples": "error",
  "no-invalid-parameter-examples": "error",
  "no-channel-trailing-slash": "error",
  "channels-kebab-case": "error",
  "security-defined": "error",
} as const

/** Differences per rule on the whole corpus (FAST_LINT_FULL=1) that are explained; see the rulesets README. */
const BUDGET: Readonly<Record<string, number>> = {
  // the first schema that reaches a shared schema differs between Redocly's walk and the model's crawl (3 results)
  "no-required-schema-properties-undefined": 3,
  // Redocly's walk order (its type tree's property order) decides which `required` set a property is checked against
  "required-string-property-missing-min-length": 228,
  // a discriminator selects the `oneOf` branch in Redocly's Ajv (discriminator: true); a format edge case
  "no-invalid-media-type-examples": 7,
}

const files = (): string[] => corpusDocuments().map((name) => `${CORPUS}/${name}`)

const lintAll = async (ruleset: Ruleset, list: readonly string[]): Promise<LintResult[]> => {
  const results: LintResult[] = []
  for (const file of list) results.push(...(await lintFile(ruleset, file)))
  return results
}

const perRule = (expected: readonly Problem[], actual: readonly Problem[]) => {
  const rules = [...new Set([...expected, ...actual].map((problem) => problem.rule))].sort()
  return rules.map((rule) => {
    const { missing, extra } = differences(
      expected.filter((problem) => problem.rule === rule),
      actual.filter((problem) => problem.rule === rule),
    )
    const total = expected.filter((problem) => problem.rule === rule).length
    return {
      rule,
      vendor: total,
      fastLint: actual.filter((problem) => problem.rule === rule).length,
      missing: missing.length,
      extra: extra.length,
    }
  })
}

const unique = (problems: readonly Problem[]): Problem[] => [
  ...new Map(problems.map((problem) => [JSON.stringify(problem), problem])).values(),
]

describe.skipIf(!hasRedocly)("C4c rules on the corpus", () => {
  it("Redocly profile against Redocly CLI", async () => {
    const list = files()
    // each Redocly alias has its own `x-webhooks` cells: the parameter and media type examples run together;
    // Redocly's composite `security-defined` runs with every part (its operation parts are C4a's rules)
    const rules = { ...REDOCLY_RULES, "no-invalid-media-type-examples": "error" } as const
    const { ruleset } = await compiled("redocly", rules)
    const actual = (await lintAll(ruleset, list))
      .map(fromResult)
      .filter((problem) => Object.hasOwn(rules, problem.rule))
    const expected = unique(runRedocly(list, rules).filter((problem) => Object.hasOwn(rules, problem.rule)))
    const table = perRule(expected, actual)
    console.table(table)
    for (const row of table) expect(row.missing + row.extra).toBeLessThanOrEqual(BUDGET[row.rule] ?? 0)
  })

  /** Spectral's ids of the C4c rules that have a Spectral implementation, by canonical id. */
  const SPECTRAL: Readonly<Record<string, string>> = {
    "typed-enum": "typed-enum",
    "duplicated-entry-in-enum": "duplicated-entry-in-enum",
    "oas2-valid-schema-example": "valid-schema-example",
    "oas3-valid-schema-example": "valid-schema-example",
    "asyncapi-schema-examples": "valid-schema-example",
    "asyncapi-schema-default": "valid-schema-example",
    "asyncapi-payload-examples": "valid-schema-example",
    "asyncapi-payload-default": "valid-schema-example",
    "oas2-valid-media-example": "valid-media-example",
    "oas3-valid-media-example": "valid-media-example",
    "asyncapi-message-examples": "valid-media-example",
    "oas3-examples-value-or-externalValue": "no-example-value-and-externalValue",
    "asyncapi-channel-no-trailing-slash": "no-channel-trailing-slash",
    "asyncapi-3-channel-no-trailing-slash": "no-channel-trailing-slash",
    "asyncapi-server-security": "server-security-defined",
  }

  it("native profile against Spectral's rules (closest pointer)", async () => {
    const list = files()
    const canonical = [...new Set(Object.values(SPECTRAL))]
    const { ruleset } = await compiled("native", Object.fromEntries(canonical.map((id) => [id, "warn"])))
    const native = (await lintAll(ruleset, list)).map(fromResult).filter((problem) => canonical.includes(problem.rule))
    const spectral: Problem[] = []
    for (const base of [oasRuleset, asyncApiRuleset]) {
      const rules = Object.fromEntries(
        Object.entries(base.rules)
          .filter(([name]) => Object.hasOwn(SPECTRAL, name))
          .map(([name, rule]) => [name, { ...rule, enabled: true }]),
      )
      const results = await lintAll({ ...base, rules }, list)
      spectral.push(...results.map(fromResult).filter((problem) => Object.hasOwn(SPECTRAL, problem.rule)))
    }
    const coarse = (problem: Problem): Problem => ({
      ...problem,
      rule: SPECTRAL[problem.rule] ?? problem.rule,
      pointer: closest(problem.file, problem.pointer),
      message: "",
    })
    const table = perRule(unique(spectral.map(coarse)), unique(native.map(coarse)))
    console.table(table)
    // Spectral's `$..` paths reach OpenAPI 3.0 `x-webhooks`, which the native rules do not lint (D-57)
    const { missing } = differences(unique(spectral.map(coarse)), unique(native.map(coarse)))
    console.log(
      `Spectral-only under x-webhooks (D-57): ${missing.filter((problem) => problem.pointer.startsWith("#/x-webhooks/")).length}`,
    )
    expect(table.length).toBeGreaterThan(0)
  }, 600_000)
})
