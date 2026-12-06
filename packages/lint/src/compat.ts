// `@aspec/lint/compat`: the `@stoplight/spectral-*` and `@stoplight/types` facades that custom functions and JavaScript
// rulesets import (the module hook maps their imports to these), the hook itself, and the converter helpers `hosted` and
// `spectralKernel` that the TypeScript `aspec lint convert --emit ts` writes calls (design chapter 16 §16.4.8, §16.7.3).

export {
  createRulesetFunction,
  Document,
  Formats,
  hosted,
  installSpectralHooks,
  Json,
  Ruleset,
  RulesetValidationError,
  Spectral,
  spectralCore,
  spectralFormats,
  spectralFunctions,
  spectralKernel,
  spectralModules,
  spectralParsers,
  spectralRulesets,
  spectralRuntime,
  stoplightTypes,
  Yaml,
  type HostedFunction,
  type InstallOptions,
  type RulesetFunctionImplementation,
  type RulesetFunctionSpec,
  type SpectralCoreFunction,
  type SpectralRuleInfo,
  type SpectralThen,
} from "@aspec/lint-compat"
