// spectral:arazzo as compiled IR, built on first use: the rule table is compiled when a ruleset extends
// `spectral:arazzo` (or reads it), and the Arazzo functions (`@api-spec/lint-functions/arazzo`) and the Arazzo schema are
// imported on the first call of one of its functions, so a lint without Arazzo loads none of them (design P7).

import type { RuleFunction } from "@api-spec/lint-core"
import { ANY_INPUT, coreFunctions, defineFunction } from "@api-spec/lint-functions"
import type * as Arazzo from "@api-spec/lint-functions/arazzo"
import { compileBuiltinRuleset, type FunctionRegistry } from "../compile.ts"
import { lazyFunction } from "../lazy.ts"
import type { BuiltinRuleset } from "../types.ts"
import { FORMAT_WORLDS } from "../worlds.ts"
import { ARAZZO_DEFINITION } from "./definition.ts"

/** The rule functions of the module, by name. */
const NAMES = [
  "arazzoStepFailureActionsValidation",
  "arazzoStepIdUniqueness",
  "arazzoStepOutputNamesValidation",
  "arazzoStepParametersValidation",
  "arazzoStepRequestBodyValidation",
  "arazzoStepSuccessActionsValidation",
  "arazzoStepSuccessCriteriaValidation",
  "arazzoStepValidation",
  "arazzoWorkflowDependsOnValidation",
  "arazzoWorkflowIdUniqueness",
  "arazzoWorkflowOutputNamesValidation",
] as const satisfies readonly (keyof typeof Arazzo)[]

/** The functions Spectral wraps in `createRulesetFunction`: they have an options validator (and accept no options). */
const VALIDATED: ReadonlySet<string> = new Set([
  "arazzoDocumentSchema",
  "arazzoStepIdUniqueness",
  "arazzoStepOutputNamesValidation",
  "arazzoWorkflowOutputNamesValidation",
])

/** A stand-in with the function's name and, when it has one, its options validator (none accepts options). */
export const stub = (name: string): RuleFunction => {
  if (VALIDATED.has(name)) return defineFunction({ name, input: ANY_INPUT, options: null }, () => undefined)
  return Object.defineProperty(() => undefined, "name", { value: name })
}

/** The Arazzo schema (vendored from spectral-rulesets 1.23.1 `src/arazzo/schemas`) and the schemas it references. */
export const loadArazzoSchemas = async (): Promise<Arazzo.ArazzoDocumentSchemas> => {
  const [arazzo, draft2020, validation] = await Promise.all([
    import("../schemas/arazzo/v1.0/index.json", { with: { type: "json" } }),
    import("../schemas/json-schema/draft-2020-12/index.json", { with: { type: "json" } }),
    import("../schemas/json-schema/draft-2020-12/validation.json", { with: { type: "json" } }),
  ])
  return { arazzo1_0: arazzo.default, references: [draft2020.default, validation.default] }
}

const lazyArazzo = (name: (typeof NAMES)[number]): RuleFunction =>
  lazyFunction(stub(name), async () => (await import("@api-spec/lint-functions/arazzo"))[name])

/** The functions of spectral:arazzo by name, each loading `@api-spec/lint-functions/arazzo` on its first call. */
export const arazzoFunctions = (): FunctionRegistry =>
  Object.freeze({
    ...Object.fromEntries(NAMES.map((name) => [name, lazyArazzo(name)])),
    arazzoDocumentSchema: lazyFunction(stub("arazzoDocumentSchema"), async () => {
      const [module, schemas] = await Promise.all([import("@api-spec/lint-functions/arazzo"), loadArazzoSchemas()])
      return module.createArazzoDocumentSchema(schemas)
    }),
  })

let compiled: BuiltinRuleset | undefined

/** `spectral:arazzo` (Spectral's `arazzo` ruleset of spectral-rulesets 1.23.1) as compiled IR, compiled once. */
export const arazzoRuleset = (): BuiltinRuleset => {
  compiled ??= compileBuiltinRuleset({
    name: "spectral:arazzo",
    definition: ARAZZO_DEFINITION,
    functions: { ...coreFunctions, ...arazzoFunctions() },
    worlds: FORMAT_WORLDS,
  })
  return compiled
}
