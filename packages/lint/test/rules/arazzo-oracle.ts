// Spectral 6.17.1's Arazzo functions (@stoplight/spectral-rulesets 1.23.1 `dist/arazzo/functions`) as the oracle of
// fast-lint's `src/rules/spectral/arazzo`, and the differential call: both on the same input, options and context.

import { createRequire } from "node:module"
import type { RuleFunction } from "../../src/core/index.ts"
import * as mine from "../../src/rules/spectral/arazzo/index.ts"
import { outcome, spectralContext, toContext, type CaseContext, type Js } from "./oracle.ts"

const require = createRequire(import.meta.url)

export const arazzoOracle: Readonly<Record<string, Js>> = require("@stoplight/spectral-rulesets/dist/arazzo/functions")

const dist = "@stoplight/spectral-rulesets/dist/arazzo/schemas"

/** The Arazzo schema as spectral-rulesets ships it, and the schemas it references. */
export const arazzoSchemas = (): mine.ArazzoDocumentSchemas => ({
  arazzo1_0: require(`${dist}/arazzo/v1.0/index.json`),
  references: [
    require(`${dist}/json-schema/draft-2020-12/index.json`),
    require(`${dist}/json-schema/draft-2020-12/validation.json`),
  ],
})

/** Every Spectral Arazzo rule function and its fast-lint counterpart, by name. */
export const ARAZZO_PAIRS: Readonly<Record<string, readonly [Js, RuleFunction]>> = Object.fromEntries(
  Object.entries({
    ...mine.arazzoFunctions,
    arazzoDocumentSchema: mine.createArazzoDocumentSchema(arazzoSchemas()),
  }).map(([name, fn]) => [name, [arazzoOracle[name], fn] as const]),
)

/** Runs Spectral's Arazzo function and fast-lint's on the same input, options and context. */
export const compareArazzo = async (
  name: string,
  input: unknown,
  options: unknown = null,
  spec: CaseContext = {},
): Promise<{ readonly expected: string; readonly actual: string }> => {
  const [oracle, fn] = ARAZZO_PAIRS[name]!
  const expected = await outcome(() => oracle(input, options, spectralContext(spec)))
  const actual = await outcome(() => fn(input, options, toContext(spectralContext(spec))))
  return { expected, actual }
}

/** The outcome of a plain helper (`arazzoRuntimeExpressionValidation`, `arazzoCriterionValidation`) in both. */
export const compareHelper = (
  name: "arazzoRuntimeExpressionValidation" | "arazzoCriterionValidation",
  args: readonly unknown[],
) => {
  const run = (fn: (...values: unknown[]) => unknown): string => {
    try {
      return JSON.stringify(fn(...args)) ?? "undefined"
    } catch {
      return "throws"
    }
  }
  return { expected: run(arazzoOracle[name]), actual: run(mine[name] as (...values: unknown[]) => unknown) }
}
