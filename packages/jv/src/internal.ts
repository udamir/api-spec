/**
 * `@api-spec/jv/internal`: internal, no compatibility guarantee. The Spectral-kernel helpers `@api-spec/lint` runs its
 * Spectral functions with (dialect detection, Spectral's result wording, the kernels of `oasExample`, `oasSchema` and
 * the AsyncAPI example functions, Redocly's wording of one Ajv error). Not covered by semver: any release may change
 * or remove them; `@api-spec/lint` depends on the exact version of `@api-spec/jv` it was built with. Use `@api-spec/jv` and
 * `@api-spec/jv/examples` instead.
 *
 * @packageDocumentation
 */

// The public types the helpers' signatures use (the same declarations as in `@api-spec/jv` and `@api-spec/jv/examples`).
export type {
  AjvError,
  CheckOptions,
  CheckResult,
  CompileIssue,
  DialectName,
  SchemaFunctionOptions,
  SchemaResult,
  Scope,
} from "./types.ts"
export type { JsonPath, Segment } from "./base.ts"
export type { PreparedSchema } from "./prepared.ts"
export type { SchemaValidator, SchemaValidatorOptions, StandaloneCheck } from "./standalone.ts"
export type { CoreParameters, MetaValidation } from "./parameters.ts"
export type { Suggestion } from "./examples/types.ts"

export { detectDialect, extractDraftVersion, resolveDialect } from "./dialect.ts"
export { issueResults } from "./standalone.ts"
export { plainResults, rewriteNullable, schemaResults } from "./spectral-results.ts"
export { oasExampleResults, type OasExampleCall } from "./examples/spectral-example.ts"
export { scopeKey, type ExampleOptions } from "./examples/spectral-items.ts"
export {
  oasSchemaResults,
  standaloneHost,
  type OasSchemaCall,
  type SpectralHost,
  type SpectralPlan,
} from "./examples/spectral-schema.ts"
export {
  messageExampleResults,
  payloadExampleResults,
  schemaExampleResults,
  type SchemaFragment,
} from "./examples/spectral-asyncapi.ts"
export { redoclyProblem, type ExampleProblem } from "./examples/redocly-errors.ts"
