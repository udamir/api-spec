// Public API of src/rules: the built-in rulesets as compiled IR (`spectral:oas`, `spectral:asyncapi` and
// `spectral:arazzo` as presets over the unified catalog, `aspec:protoapi`), the Spectral implementations and the
// definitions behind them, the `buf.yaml` configuration of the protoapi ruleset, and the unified rule catalog (its
// data loaded on first use).

import { ARAZZO_DEFINITION } from "./spectral/arazzo/definition.ts"
import { ASYNCAPI_DEFINITION } from "./spectral/asyncapi/definition.ts"
import { OAS_DEFINITION } from "./spectral/oas/definition.ts"

export { givenTargets, resolveAlias, type Aliases, type FormatWorlds } from "./builtin/aliases.ts"
export * from "./catalog/index.ts"
export { compileBuiltinRuleset, type BuiltinCompileOptions, type FunctionRegistry } from "./builtin/compile.ts"
export { builtinFunctions, documentSchemaFunctions } from "./builtin/functions.ts"
export { DEFAULT_BUF_CONFIG, type BufLintConfig } from "./buf/config.ts"
export { protoapiRuleName, protoapiRulesetFor, type ProtoapiOptions } from "./buf/ruleset.ts"
export { FORMAT_WORLDS } from "./builtin/worlds.ts"
export { arazzoFunctions, arazzoRuleset, loadArazzoSchemas } from "./spectral/arazzo/ruleset.ts"
export {
  ASYNCAPI_PARSER_RULE_IDS,
  asyncApiParserFunctions,
  asyncApiParserImplementation,
  asyncApiParserRuleset,
} from "./parser-js/ruleset.ts"
export {
  builtinRulesets,
  builtinRulesetsFor,
  loadNativePreset,
  protoapiDefault,
  protoapiRuleset,
} from "./builtin/builtins.ts"
export { nativeOptions, optionsOf, type NativeOption } from "./builtin/native-options.ts"
export {
  compileNativePreset,
  DEFAULT_PRESET,
  isNativePresetName,
  NATIVE_PRESET_NAMES,
  type NativePresetOptions,
} from "./builtin/native-presets.ts"
export { loadNativeImplementations, nativeImplementation } from "./builtin/native.ts"
export {
  asyncApiRuleset,
  oasRuleset,
  SPECTRAL_IMPLEMENTATIONS,
  type SpectralPresetName,
} from "./builtin/implementations.ts"
export {
  compileSpectralPreset,
  linkSpectralPreset,
  readPresetsData,
  type PresetRow,
  type SpectralPresetOptions,
  type SpectralPresetsData,
} from "./builtin/presets.ts"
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
} from "./builtin/types.ts"
