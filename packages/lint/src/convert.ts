// `@api-spec/lint/convert`: the converter from Spectral, Redocly, vacuum and ESLint (graphql-eslint) configurations to
// native tree rules (`aspec lint convert`, design chapter 16 §16.7): `convert` writes an `aspec-lint.yaml` with each
// custom rule converted where the conversion is exact (or approximate, on request) and verifies it on documents (given
// none: the configuration's `apis`, else built-in samples);
// `verify` compares the results of two configurations on documents and generated mutations.

export { convertAndVerify as convert, verify } from "./convert/index.ts"
export type { Result, RulesetInput } from "./linter/index.ts"
export type { LoadedRuleset } from "./config/index.ts"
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
} from "./convert/index.ts"
