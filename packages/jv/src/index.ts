// Public API of @fast-lint/validator.

export type {
  AjvError,
  CheckOptions,
  CheckResult,
  CompileIssue,
  DialectName,
  DocumentValidatorOptions,
  SchemaFunctionOptions,
  SchemaResult,
  Scope,
} from "./types.ts"
export { DocumentValidator } from "./document.ts"
export { SchemaValidator, issueResults, type SchemaValidatorOptions, type StandaloneCheck } from "./standalone.ts"
export type { PreparedSchema } from "./prepared.ts"
export { loadFallback, fallbackLoaded } from "./fallback.ts"
export { detectDialect, extractDraftVersion, resolveDialect } from "./dialect.ts"
export { betterAjvErrors, type BetterError } from "./better-errors.ts"
export { plainResults, rewriteNullable, schemaResults } from "./spectral-results.ts"
export { equal } from "./equal.ts"
export type { SNode as SchemaNode } from "./node.ts"
