// Public API of `fast-lint`: lint files, text and parsed documents of OpenAPI, AsyncAPI and protobuf modules with
// Spectral rulesets, `buf.yaml` or the built-in rulesets; the embedding API for hosts that parsed the document.

export { FastLintError, type ErrorCode, type LintResult, type Ruleset } from "@fast-lint/core"
export type { ConfigReport, LoadedRuleset, LoadOptions, ReportRule, ReportSetting } from "@fast-lint/loader"
export type { CompatMode } from "@fast-lint/rulesets"
export { clearRulesetCache, loadRuleset } from "./cache.ts"
export { COMPAT_MODES, isCompatMode } from "./compat.ts"
export { configReport } from "./config.ts"
export { lintDocument, lintOperation } from "./embed.ts"
export { operationEntries, operationMap, referencedPointers } from "./entries.ts"
export { createLinter, lint } from "./lint.ts"
export { countResults, resultsUnder, summarize } from "./summary.ts"
export type * from "./types.ts"
export { VERSION } from "./version.ts"
