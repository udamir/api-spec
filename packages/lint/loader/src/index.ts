// Public API of @fast-lint/loader: Spectral rulesets (YAML, JSON, JavaScript, TypeScript), `fast-lint.yaml`,
// `redocly.yaml` and `buf.yaml` loaded into the compiled ruleset IR of `@fast-lint/core` (Spectral rulesets with
// Spectral's semantics and validation errors), and configuration files found together merged as layers (D-55).

export { loadBufRulesets, type BufModuleRuleset } from "./buf.ts"
export { compileRuleset, CompiledInput, type CompileOptions, type LoadedRuleset } from "./definition/compile.ts"
export {
  findConfigFiles,
  findRuleset,
  isDefaultRulesetFile,
  isNativeConfigFile,
  isRedoclyConfigFile,
  type ConfigFiles,
} from "./discover.ts"
export {
  isValidationError,
  RulesetValidationError,
  type ErrorLocation,
  type RulesetValidationErrorCode,
  type SourceContext,
} from "./errors.ts"
export { compatImporter, defaultIO, type LoaderIO, type ModuleImporter } from "./io.ts"
export type { ConfigReport, ReportRule, ReportSetting } from "./layers/report.ts"
export { describeConfiguration, loadRuleset, loadVendorFiles, type LoadOptions } from "./load.ts"
export { assertValidRuleset } from "./validate/index.ts"
