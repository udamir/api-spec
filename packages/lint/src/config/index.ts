// Public API of src/config: `aspec-lint.yaml` loaded into the compiled ruleset IR of `src/core`, configuration
// discovery, ignore files, and the migration of tool configurations to an `aspec-lint.yaml`.

export { findConfigFiles, findVendorFiles, isNativeConfigFile, type ConfigFiles } from "./discover.ts"
export { ConfigError, type ErrorLocation, type ConfigErrorCode, type SourceContext } from "./errors.ts"
export type { IgnoreReadOptions } from "./ignore/index.ts"
export { IGNORE_FILE, ignoreFileText, loadIgnoreFile } from "./ignore/lazy.ts"
export type { IgnoreEntry, IgnoreFile, IgnoredProblem, LintedDocument } from "./ignore/types.ts"
export { defaultIO, moduleImporter, type LoaderIO, type ModuleImporter } from "./io.ts"
export type { LoadedRuleset } from "./loaded.ts"
export { loadRuleset, settingEntries, type LoadOptions } from "./load.ts"
export { describeConfiguration, type ConfigReport, type ReportRule, type ReportSetting } from "./report.ts"
export type { SettingEntry } from "./native/index.ts"
export { migrateConfiguration } from "./migration/lazy.ts"
export type * from "./migration/types.ts"
