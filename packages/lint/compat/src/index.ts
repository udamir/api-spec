// Public API of @fast-lint/compat: the `@stoplight/spectral-*` and `@stoplight/types` facades, the module hook that
// maps a ruleset's imports and requires of them to the facades, and the importer `@fast-lint/loader` uses.

export {
  DEFAULT_PARSER_OPTIONS,
  Document,
  Formats,
  getDiagnosticSeverity,
  Ruleset,
  RULESET_DEFINITION,
  RulesetValidationError,
  Spectral,
  spectralCore,
} from "./core.ts"
export {
  createRulesetFunction,
  settled,
  type RulesetFunctionImplementation,
  type RulesetFunctionSpec,
} from "./create-function.ts"
export { FACADE_SCHEME, facadeSource } from "./hook/facades.ts"
export { addHookScope, installSpectralHooks, type InstallOptions } from "./hook/install.ts"
export { transformSource, type Transformed } from "./hook/transform.ts"
export { defaultExport, importModule, packageRoot } from "./importer.ts"
export { spectralFormats, spectralFunctions, spectralModules } from "./modules.ts"
export { Json, parseJson, parseYaml, spectralParsers, Yaml, type Parser, type ParserResult } from "./parsers.ts"
export { spectralRulesets, toDefinition } from "./rulesets.ts"
export { spectralRuntime } from "./runtime.ts"
export { stoplightTypes } from "./stoplight-types.ts"
