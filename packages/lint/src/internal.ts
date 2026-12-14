// `@api-spec/lint/internal` (internal: no compatibility guarantee, may change in any release): what the `aspec lint`
// command of `@api-spec/cli` needs beyond the public entries: the settings it parses (`--compat`, `--engine`), `config
// print`, `explain` (with the catalog's version words), `migrate`, a Redocly rule set compiled in memory (the engine stage), the Redocly dialect's locations and progress lines, and two helpers of the linter whose
// behaviour the command's output must share (`itemAt`, the text collation of targets).

import type { ConvertOptions, ConvertResult } from "./convert/index.ts"
import type * as RedoclyReporters from "./report/redocly/index.ts"

export { itemAt, textCollator } from "./core/index.ts"
export {
  COMPAT_MODES,
  configReport,
  defaultRulesetNotes,
  ENGINES,
  explain,
  isCompatMode,
  isEngine,
  redoclyApiAlias,
  redoclyLocator,
  versionsText,
} from "./linter/index.ts"
export type {
  CompatMode,
  ConfigReport,
  EngineChoice,
  Explanation,
  RedoclyLocate,
  ReportRule,
  ReportSetting,
  RuleExplanation,
} from "./linter/index.ts"
export {
  loadRuleset as loadRulesetUncached,
  loadVendorFiles,
  migrateConfiguration,
  redoclyRuleset,
} from "./config/index.ts"
export type {
  LoadedRuleset,
  MigrateOptions,
  MigrationDialect,
  MigrationResult,
  NativeRuleMigration,
  RedoclyRuleSeverity,
  VendorRuleMigration,
} from "./config/index.ts"

/** The Redocly reporters with the command line's progress lines (`validatingLine`, `lintSummary`), loaded on first use. */
export type RedoclyModule = typeof RedoclyReporters
export type { ApiLine } from "./report/redocly/index.ts"

/** Loads the Redocly reporters (only a run with a Redocly format or the Redocly dialect needs them). */
export const loadRedoclyReporters = (): Promise<RedoclyModule> => import("./report/redocly/index.ts")

/**
 * The converter without its verification (`aspec lint migrate --native` verifies on its own documents), loaded on
 * first use.
 */
export const convertRules = async (options: ConvertOptions = {}): Promise<ConvertResult> =>
  (await import("./convert/index.ts")).convert(options)
