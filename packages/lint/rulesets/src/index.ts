// Public API of @fast-lint/rulesets: the built-in rulesets as compiled IR (`spectral:oas`, `spectral:asyncapi` and
// `spectral:arazzo` as presets over the unified catalog, `fast-lint:protoapi`), the Spectral implementations and the
// definitions behind them, the `buf.yaml` configuration of the protoapi ruleset, and the unified rule catalog (its
// data loaded on first use).

import { ARAZZO_DEFINITION } from "./arazzo/definition.ts"
import { ASYNCAPI_DEFINITION } from "./asyncapi/definition.ts"
import { OAS_DEFINITION } from "./oas/definition.ts"

export { givenTargets, resolveAlias, type Aliases, type FormatWorlds } from "./aliases.ts"
export * from "./catalog/index.ts"
export { compileBuiltinRuleset, type BuiltinCompileOptions, type FunctionRegistry } from "./compile.ts"
export { builtinFunctions, documentSchemaFunctions } from "./functions.ts"
export { DEFAULT_BUF_CONFIG, type BufLintConfig } from "./protoapi/config.ts"
export { protoapiRuleName, protoapiRulesetFor, type ProtoapiOptions } from "./protoapi/ruleset.ts"
export { FORMAT_WORLDS } from "./worlds.ts"
export { arazzoFunctions, arazzoRuleset, loadArazzoSchemas } from "./arazzo/ruleset.ts"
export {
  ASYNCAPI_PARSER_RULE_IDS,
  asyncApiParserFunctions,
  asyncApiParserImplementation,
  asyncApiParserRuleset,
} from "./asyncapi-parser/ruleset.ts"
export { builtinRulesets, builtinRulesetsFor, loadNativePreset, protoapiDefault, protoapiRuleset } from "./builtins.ts"
export { nativeOptions, optionsOf, type NativeOption } from "./native-options.ts"
export {
  compileNativePreset,
  DEFAULT_PRESET,
  isNativePresetName,
  NATIVE_PRESET_NAMES,
  type NativePresetOptions,
} from "./native-presets.ts"
export { loadNativeImplementations, nativeImplementation } from "./native.ts"
export { asyncApiRuleset, oasRuleset, SPECTRAL_IMPLEMENTATIONS, type SpectralPresetName } from "./implementations.ts"
export {
  compileSpectralPreset,
  linkSpectralPreset,
  readPresetsData,
  type PresetRow,
  type SpectralPresetOptions,
  type SpectralPresetsData,
} from "./presets.ts"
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
