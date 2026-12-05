// `@aspec/lint/rule`: the rule API's report contract (results, locations, severities). `defineRule` and the node view
// join it with the tree engine; the entry exists from the first release so its path never changes.

export type {
  JsonPath,
  LintResult,
  Location,
  Position,
  Range,
  RelatedLocation,
  Segment,
  Severity,
  SeverityName,
  Suggestion,
} from "@aspec/lint-core"
