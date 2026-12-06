// `@aspec/lint`: lint files and text of OpenAPI, AsyncAPI, Arazzo, GraphQL schemas and protobuf modules with
// `aspec-lint.yaml`, Spectral, Redocly and vacuum configurations, `buf.yaml` or the built-in rulesets. Product surface
// under semver (design chapter 16 §16.4.8): `lint`, `createLinter`, `loadRuleset`, `explain` and their types. The
// command line is `aspec lint` of the `aspec` package; hosts that parsed the document use `@aspec/lint/embed`.

import { explain as explainRule, type LintOptions } from "@aspec/lint-library"
import type { Explanation } from "./explain-types.ts"

export { AspecLintError, type ErrorCode } from "@aspec/lint-core"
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
  TextEncoding,
} from "@aspec/lint-core"
export type { LoadedRuleset, LoadOptions } from "@aspec/lint-loader"
export type { CompatMode } from "@aspec/lint-rulesets"
export { createLinter, DEFAULT_RULESET, lint, loadRuleset, VERSION } from "@aspec/lint-library"
export type {
  GeneratedIgnoreFile,
  LintedResults,
  Linter,
  LintInput,
  LintOptions,
  Result,
  RuleInfo,
  RulesetInput,
  SuppressionReport,
  UnusedSuppression,
} from "@aspec/lint-library"
export type { Explanation, RuleConfigurationSource, RuleExplanation, RuleOption } from "./explain-types.ts"

/**
 * Explains a rule id (canonical, or a vendor's alias: `operation-description`, `oas3-schema`, `no-unused-components`):
 * the catalog rules it names, their options and where the configuration (`options.ruleset`, or the one found in
 * `options.cwd`) sets them. Rejects as `lint` does when the configuration cannot be loaded.
 */
export const explain: (id: string, options?: LintOptions) => Promise<Explanation> = explainRule
