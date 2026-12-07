// `@api-spec/lint/embed`: the embedding API without Node APIs (no file system, no ruleset files), for hosts that lint
// documents they have parsed, in a worker or a browser. Product surface under semver (design chapter 16 §16.4.8).

export {
  countResults,
  lintDocument,
  lintOperation,
  operationEntries,
  operationMap,
  referencedPointers,
  resultsUnder,
  summarize,
} from "@api-spec/lint-library/embed"
export type {
  Counts,
  EmbedOptions,
  EmbedReport,
  EntryMap,
  HostDocument,
  LintSummary,
  OperationEntry,
  OperationOptions,
  OperationReport,
  Result,
  SeverityCounts,
} from "@api-spec/lint-library/embed"
export type {
  AbortSignalLike,
  JsonPath,
  LintResult,
  Location,
  Position,
  Range,
  RelatedLocation,
  Segment,
  SeverityNumber,
  Suggestion,
  SuppressionDirective,
} from "@api-spec/lint-core"
export type { LoadedRuleset } from "@api-spec/lint-loader"
