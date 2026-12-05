// Public API of `fast-lint`: lint files, text and parsed documents of OpenAPI, AsyncAPI and protobuf modules with
// Spectral rulesets, `buf.yaml` or the built-in rulesets; the embedding API for hosts that parsed the document.

export { FastLintError, type ErrorCode, type LintResult, type Ruleset } from "@aspec/lint-core"
export type { ConfigReport, LoadedRuleset, LoadOptions, ReportRule, ReportSetting } from "@aspec/lint-loader"
export { redoclyLocator, type LineCol, type RedoclyLocate } from "@aspec/lint-adapters"
export type { CompatMode } from "@aspec/lint-rulesets"
export { DEFAULT_RULESET, defaultRulesetNotes } from "./builtin.ts"
export { clearRulesetCache, loadRuleset } from "./cache.ts"
export { COMPAT_MODES, isCompatMode } from "./compat.ts"
export { configReport } from "./config.ts"
export { lintDocument, lintOperation } from "./embed.ts"
export { explain, type Explanation, type RuleConfiguration, type RuleExplanation } from "./explain.ts"
export { operationEntries, operationMap, referencedPointers } from "./entries.ts"
export { createLinter, lint } from "./lint.ts"
export { redoclyApiAlias } from "./redocly-apis.ts"
export { countResults, resultsUnder, summarize } from "./summary.ts"
export type * from "./types.ts"
export { VERSION } from "./version.ts"
