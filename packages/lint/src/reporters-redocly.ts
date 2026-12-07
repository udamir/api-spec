// `@api-spec/lint/reporters/redocly`: Redocly CLI's output formats (`--format` with a Redocly configuration), byte for byte.
// Product surface under semver (design §16.4.8); the command line's progress lines stay internal.

export {
  formatRedocly,
  isRedoclyFormatName,
  REDOCLY_FORMAT_NAMES,
  redoclyTotals,
} from "@api-spec/lint-reporters/redocly"
export type {
  RedoclyFormatName,
  RedoclyFormatOptions,
  RedoclyOutput,
  RedoclyPositions,
  RedoclyTotals,
} from "@api-spec/lint-reporters/redocly"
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
