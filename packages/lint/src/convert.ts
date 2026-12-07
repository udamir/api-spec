// `@api-spec/lint/convert`: the converter from Spectral, Redocly, vacuum and ESLint (graphql-eslint) configurations to
// native tree rules (`aspec lint convert`, design chapter 16 §16.7): `convert` writes an `aspec-lint.yaml` with each
// custom rule converted where the conversion is exact (or approximate, on request) and verifies it on documents (given
// none: the configuration's `apis`, else built-in samples);
// `verify` compares the results of two configurations on documents and generated mutations.

export { convertAndVerify as convert, verify } from "@api-spec/lint-library/convert"
export type { Result, RulesetInput } from "@api-spec/lint-library"
export type { LoadedRuleset } from "@api-spec/lint-loader"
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
export type {
  ConvertDialect,
  ConvertOptions,
  ConvertResult,
  ConvertRun,
  Difference,
  Fidelity,
  MutationTarget,
  Route,
  RuleConversion,
  RuleVerification,
  Side,
  Verification,
  VerificationCorpus,
  VerifyOptions,
} from "@api-spec/lint-library/convert"
