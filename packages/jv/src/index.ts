/**
 * `@api-spec/jv`: an interpreting JSON Schema validator with standard validation error objects and lint result
 * messages. The frozen public API (semver): standalone schemas (`SchemaValidator`), the schemas of one document
 * (`DocumentValidator`), the engine parameters both take and named sets of their values (`CoreParameters`,
 * `presets`), human-readable error descriptions (`describeErrors`), lint results of validation errors (`schemaResults`,
 * `plainResults`, `rewriteNullable`), the schema object behind a node (`rawSchema`) and JSON equality (`equal`).
 *
 * @packageDocumentation
 */

export type {
  ValidationError,
  CheckOptions,
  CheckResult,
  CompileIssue,
  DialectName,
  SchemaFunctionOptions,
  SchemaResult,
  Scope,
} from "./core/types.ts"
export type { Segment } from "./core/base.ts"
export { DocumentValidator, type DocumentValidatorOptions } from "./document/validator.ts"
export type { CoreParameters, MetaValidation } from "./parameters.ts"
export { presets, type CorePresets } from "./presets.ts"
export { SchemaValidator, type SchemaValidatorOptions, type StandaloneCheck } from "./standalone/validator.ts"
export type { PreparedSchema } from "./runtime/prepared.ts"
export { describeErrors, type ErrorDescription } from "./results/grouped-errors.ts"
export { plainResults, rewriteNullable, schemaResults } from "./results/schema-results.ts"
export { rawSchema } from "./compile/node.ts"
export { equal } from "./core/equal.ts"
export type { SNode as SchemaNode } from "./compile/node.ts"
