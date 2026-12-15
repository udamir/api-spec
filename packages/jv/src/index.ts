/**
 * `@api-spec/jv`: an interpreting JSON Schema validator with Ajv-identical errors and Spectral's messages. The frozen
 * public API (semver): standalone schemas (`SchemaValidator`), the schemas of one document (`DocumentValidator`), the
 * engine parameters both take and their values for Ajv and Spectral (`CoreParameters`, `presets`), better-ajv-errors'
 * wording (`betterAjvErrors`) and JSON equality (`equal`).
 *
 * @packageDocumentation
 */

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
export type { Segment } from "./base.ts"
export { DocumentValidator, type DocumentValidatorOptions } from "./document.ts"
export { presets, type CoreParameters, type CorePresets, type MetaValidation } from "./parameters.ts"
export { SchemaValidator, type SchemaValidatorOptions, type StandaloneCheck } from "./standalone.ts"
export type { PreparedSchema } from "./prepared.ts"
export { betterAjvErrors, type BetterError } from "./better-errors.ts"
export { equal } from "./equal.ts"
export type { SNode as SchemaNode } from "./node.ts"
