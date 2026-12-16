// `@api-spec/lint/internal` (internal: no compatibility guarantee, may change in any release): what the `aspec lint`
// command of `@api-spec/cli` needs beyond the public entries: `config print`, `explain`, `migrate`, the converter,
// native rules selected by id (the engine stage), and the helpers of the linter whose behaviour the command must share
// (`itemAt`, the text collation of targets, which paths are protobuf inputs, which ruleset names are built in).

import type { ConvertOptions, ConvertResult } from "./convert/index.ts"
import { asLoaded, type LoadedRuleset } from "./linter/index.ts"

export { itemAt, textCollator } from "./core/index.ts"
export { configReport, explain, isBuiltinName, isProtoPath, versionsText } from "./linter/index.ts"
export type {
  ConfigReport,
  Explanation,
  ReportRule,
  ReportSetting,
  RuleConfiguration,
  RuleExplanation,
} from "./linter/index.ts"
export type { RuleOption, RuleSetting } from "./explain-types.ts"
export { loadRuleset as loadRulesetUncached, migrateConfiguration } from "./config/index.ts"
export type { LoadedRuleset, MigrateOptions, MigrationDialect, MigrationResult } from "./config/index.ts"

/** The converter of other tools' configurations to a native `aspec-lint.yaml` (`aspec lint migrate --native`), loaded on first use. */
export const convertRules = async (options: ConvertOptions = {}): Promise<ConvertResult> =>
  (await import("./convert/index.ts")).convert(options)

/**
 * The ruleset of exactly the native rules with the given ids, every one an error (the engine stage of the `aspec`
 * contract), compiled on first use; an id the catalog does not have rejects with `ruleset-invalid`.
 */
export const nativeRuleset = async (ids: readonly string[]): Promise<LoadedRuleset> =>
  asLoaded(await (await import("./native/index.ts")).loadNativeSelection(ids, "error"))
