// `@api-spec/lint/reporters`: the output formats of `aspec lint --format` (Spectral CLI's formats; byte parity with
// spectral-formatters 1.6.0 under the `spectralCompat` option). Product surface under semver (design §16.4.8).

export { FORMAT_NAMES, formatResults, isFormatName } from "@api-spec/lint-reporters"
export type { FormatName, FormatOptions, RuleMeta } from "@api-spec/lint-reporters"
export type {
  JsonPath,
  LintResult,
  Position,
  Range,
  RelatedLocation,
  Segment,
  SeverityNumber,
  Suggestion,
} from "@api-spec/lint-core"
