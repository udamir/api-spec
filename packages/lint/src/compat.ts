// `@api-spec/lint/compat`: the `@stoplight/spectral-*` and `@stoplight/types` facades that custom functions and JavaScript
// rulesets import (the module hook maps their imports to these), the hook itself, and the converter helpers `hosted` and
// `spectralKernel` that the TypeScript `aspec lint convert --emit ts` writes calls (design chapter 16 §16.4.8, §16.7.3).
//
// Stability: the facades follow Spectral 6's API, which they reproduce; nothing of our own is promised beyond it. The
// converter helpers `hosted`, `spectralKernel` and their types `HostedFunction`, `SpectralThen`, `SpectralRuleInfo`,
// `SpectralCoreFunction` are frozen (semver from 1.0); the visitor they return is `@api-spec/lint/rule`'s `Visitor`,
// re-exported here with the rule types it names (the same declarations as `/rule`'s). `Format`, `JsonPath` and
// `Segment` are exported under the names Spectral's packages give them. Left unexported on purpose (API reports list
// them as forgotten exports): the facade's own shapes of Spectral types that Spectral names differently (`Parser`,
// `ParserResult` for `IParser`, `IParserResult`; `RuleFunction`, `FunctionContext`, `FunctionOutput` for
// `RulesetFunction`, `RulesetFunctionContext`, `IFunctionResult`), whose names would be a promise of our own, and the
// functions reached as members of the facade objects (`spectralParsers.parseYaml`, `spectralRuntime.printPath`,
// `spectralCore.getDiagnosticSeverity`, `spectralFormats.detectDialect`, …), which is how the module hook serves them.
// `installSpectralHooks`'s facade table is a `Readonly<Record<string, Readonly<Record<string, unknown>>>>`.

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
} from "@api-spec/lint-compat"
export type {
  ExamplesOptions,
  Family,
  FileLocation,
  Format,
  JsonPath,
  NodeView,
  Options,
  ParentView,
  Position,
  Profile,
  Range,
  RefView,
  Report,
  ReportPlace,
  RuleContext,
  Scope,
  Segment,
  Severity,
  Suggestion,
  Visitor,
} from "@api-spec/lint-core"
