// `@api-spec/lint/reporters`: the output formats of `aspec lint --format`, each written from its format's own
// specification. Product surface under semver (design §16.4.8).

export { FORMAT_NAMES, formatResults, isFormatName } from "./report/index.ts"
export type { FormatName, FormatOptions, RuleMeta } from "./report/index.ts"
export type {
  JsonPath,
  LintResult,
  Position,
  Range,
  RelatedLocation,
  Segment,
  SeverityNumber,
  Suggestion,
} from "./core/index.ts"
