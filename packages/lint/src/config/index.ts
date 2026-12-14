// Public API of src/config: Spectral rulesets (YAML, JSON, JavaScript, TypeScript), `fast-lint.yaml`,
// `redocly.yaml` and `buf.yaml` loaded into the compiled ruleset IR of `src/core` (Spectral rulesets with
// Spectral's semantics and validation errors), and configuration files found together merged as layers (D-55).

export { loadBufRulesets, type BufModuleRuleset } from "./buf.ts"
export { compileRuleset, CompiledInput, type CompileOptions, type LoadedRuleset } from "./definition/compile.ts"
export {
  findConfigFiles,
  findRuleset,
  findVendorFiles,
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
export type { IgnoreReadOptions } from "./ignore/index.ts"
export { ignoreFileText, loadIgnoreFile, REDOCLY_IGNORE_FILE } from "./ignore/lazy.ts"
export type { IgnoreEntry, IgnoreFile, IgnoreFormat, IgnoredProblem, LintedDocument } from "./ignore/types.ts"
export { compatImporter, defaultIO, type LoaderIO, type ModuleImporter } from "./io.ts"
export type { ConfigReport, ReportRule, ReportSetting } from "./layers/report.ts"
export { describeConfiguration, loadRuleset, loadVendorFiles, type LoadOptions } from "./load.ts"
export { redoclyRuleset, type RedoclyRuleSeverity } from "./redocly-rules.ts"
export { migrateConfiguration, migrateWithRules } from "./migration/lazy.ts"
export type { MigrationWithRules } from "./migration/index.ts"
export type * from "./migration/types.ts"
export { assertValidRuleset } from "./validate/index.ts"
