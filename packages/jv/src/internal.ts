/**
 * `@aspec/jv/internal`: internal, no compatibility guarantee. The Spectral-kernel helpers `@aspec/lint` runs its
 * Spectral functions with (dialect detection, Spectral's result wording, the kernels of `oasExample`, `oasSchema` and
 * the AsyncAPI example functions, Redocly's wording of one Ajv error). Not covered by semver: any release may change
 * or remove them; `@aspec/lint` depends on the exact version of `@aspec/jv` it was built with. Use `@aspec/jv` and
 * `@aspec/jv/examples` instead.
 *
 * @packageDocumentation
 */

// The public types the helpers' signatures use (the same declarations as in `@aspec/jv` and `@aspec/jv/examples`).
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
