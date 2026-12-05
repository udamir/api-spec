// `@aspec/lint/compat`: the `@stoplight/spectral-*` and `@stoplight/types` facades that custom functions and JavaScript
// rulesets import (the module hook maps their imports to these), and the hook itself.

export {
  createRulesetFunction,
  Document,
  Formats,
  installSpectralHooks,
  Json,
  Ruleset,
  RulesetValidationError,
  Spectral,
  spectralCore,
  spectralFormats,
  spectralFunctions,
  spectralModules,
  spectralParsers,
  spectralRulesets,
  spectralRuntime,
  stoplightTypes,
  Yaml,
  type InstallOptions,
  type RulesetFunctionImplementation,
  type RulesetFunctionSpec,
} from "@aspec/lint-compat"
