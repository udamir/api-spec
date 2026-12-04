// Public API of @fast-lint/rulesets: the built-in rulesets as compiled IR (`spectral:oas`, `spectral:asyncapi`,
// `fast-lint:protoapi`), the `buf.yaml` configuration of the protoapi ruleset, the definitions behind them, and the
// unified rule catalog (loaded on first use).

import { ARAZZO_DEFINITION } from "./arazzo/definition.ts"
import { arazzoRuleset } from "./arazzo/ruleset.ts"
import { ASYNCAPI_DEFINITION } from "./asyncapi/definition.ts"
import { compileBuiltinRuleset } from "./compile.ts"
import { builtinFunctions } from "./functions.ts"
import { OAS_DEFINITION } from "./oas/definition.ts"
import { protoapiRulesetFor } from "./protoapi/ruleset.ts"
import type { BuiltinRuleset } from "./types.ts"
import { FORMAT_WORLDS } from "./worlds.ts"

export { givenTargets, resolveAlias, type Aliases, type FormatWorlds } from "./aliases.ts"
export * from "./catalog/index.ts"
export { compileBuiltinRuleset, type BuiltinCompileOptions, type FunctionRegistry } from "./compile.ts"
export { builtinFunctions, documentSchemaFunctions } from "./functions.ts"
export { DEFAULT_BUF_CONFIG, type BufLintConfig } from "./protoapi/config.ts"
export { protoapiRuleName, protoapiRulesetFor, type ProtoapiOptions } from "./protoapi/ruleset.ts"
export { FORMAT_WORLDS } from "./worlds.ts"
export { arazzoFunctions, arazzoRuleset, loadArazzoSchemas } from "./arazzo/ruleset.ts"
export { ARAZZO_DEFINITION, ASYNCAPI_DEFINITION, OAS_DEFINITION }
export type {
  AliasDefinition,
  AliasTarget,
  BuiltinRuleset,
  RuleDefinition,
  RuleDefinitions,
  RulesetDefinition,
  SeverityDefinition,
  ThenDefinition,
} from "./types.ts"

const compile = (name: string, definition: typeof OAS_DEFINITION): BuiltinRuleset =>
  compileBuiltinRuleset({ name, definition, functions: builtinFunctions, worlds: FORMAT_WORLDS })

/** `spectral:oas` (Spectral's `oas` ruleset of spectral-rulesets 1.23.1) as compiled IR. */
export const oasRuleset: BuiltinRuleset = compile("spectral:oas", OAS_DEFINITION)

/** `spectral:asyncapi` (Spectral's `asyncapi` ruleset of spectral-rulesets 1.23.1) as compiled IR. */
export const asyncApiRuleset: BuiltinRuleset = compile("spectral:asyncapi", ASYNCAPI_DEFINITION)

/** `fast-lint:protoapi` with buf's defaults (no `buf.yaml`: version v1, `DEFAULT`). */
export const protoapiRuleset: BuiltinRuleset = protoapiRulesetFor(undefined)

/** The built-in rulesets by the name a ruleset's `extends` uses (`spectral:arazzo` is compiled on first read). */
export const builtinRulesets: Readonly<Record<string, BuiltinRuleset>> = Object.freeze({
  "spectral:oas": oasRuleset,
  "spectral:asyncapi": asyncApiRuleset,
  get "spectral:arazzo"(): BuiltinRuleset {
    return arazzoRuleset()
  },
  "fast-lint:protoapi": protoapiRuleset,
})
