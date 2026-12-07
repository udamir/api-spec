// The library (`src/linter`, internal: the published entries `.` and `/embed` re-export a curated part): lint
// files, text and parsed documents of OpenAPI, AsyncAPI, Arazzo, GraphQL and protobuf modules; the embedding API for
// hosts that parsed the document; what the command group needs besides.

export { AspecLintError, type ErrorCode, type LintResult, type Ruleset } from "../core/index.ts"
export type { ConfigReport, LoadedRuleset, LoadOptions, ReportRule, ReportSetting } from "../config/index.ts"
export { redoclyLocator, type LineCol, type RedoclyLocate } from "../parse/index.ts"
export type { CompatMode } from "../rules/index.ts"
export { asLoaded, DEFAULT_RULESET, defaultRulesetNotes } from "./builtin.ts"
export { clearRulesetCache, loadRuleset } from "./cache.ts"
export { COMPAT_MODES, isCompatMode } from "./compat.ts"
export { ENGINES, isEngine, type EngineChoice } from "./engine-choice.ts"
export { configReport } from "./config.ts"
export { lintDocument, lintOperation } from "./embed.ts"
export { explain, type Explanation, type RuleConfiguration, type RuleExplanation } from "./explain.ts"
export { operationEntries, operationMap, referencedPointers } from "./entries.ts"
export { createLinter, lint } from "./lint.ts"
export { redoclyApiAlias } from "./redocly-apis.ts"
export { countResults, resultsUnder, summarize } from "./summary.ts"
export type * from "./types.ts"
export { VERSION } from "./version.ts"
export { versionsText } from "./versions-text.ts"
