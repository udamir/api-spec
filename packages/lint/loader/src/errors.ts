// Spectral's ruleset validation errors (spectral-core `RulesetValidationError`): a code, a message and the path of
// the offending value in the ruleset definition, plus the ruleset file and range when the ruleset was read from a
// YAML or JSON file.

import type { JsonPath, Range } from "@api-spec/lint-core"

export type RulesetValidationErrorCode =
  | "generic-validation-error"
  | "invalid-ruleset-definition"
  | "invalid-parser-options-definition"
  | "invalid-alias-definition"
  | "invalid-extend-definition"
  | "invalid-rule-definition"
  | "invalid-override-definition"
  | "invalid-function-options"
  | "invalid-given-definition"
  | "invalid-severity"
  | "invalid-format"
  | "undefined-function"
  | "undefined-alias"

const CODES: ReadonlySet<string> = new Set<RulesetValidationErrorCode>([
  "generic-validation-error",
  "invalid-ruleset-definition",
  "invalid-parser-options-definition",
  "invalid-alias-definition",
  "invalid-extend-definition",
  "invalid-rule-definition",
  "invalid-override-definition",
  "invalid-function-options",
  "invalid-given-definition",
  "invalid-severity",
  "invalid-format",
  "undefined-function",
  "undefined-alias",
])

/** Where an error is in the ruleset file. */
export interface ErrorLocation {
  readonly source?: string | undefined
  readonly range?: Range | undefined
}

/** One invalid value of a ruleset definition, with Spectral's code, message and path. */
export class RulesetValidationError extends Error {
  readonly code: RulesetValidationErrorCode
  readonly path: string[]
  readonly source: string | undefined
  readonly range: Range | undefined

  constructor(code: RulesetValidationErrorCode, message: string, path: readonly string[], location?: ErrorLocation) {
    super(message)
    this.name = "RulesetValidationError"
    this.code = code
    this.path = [...path]
    this.source = location?.source
    this.range = location?.range
  }
}

/** Locates paths of the ruleset file (Spectral's `RulesetSourceContext`). */
export interface SourceContext {
  readonly source: string
  locate(path: JsonPath): Range | undefined
}

/**
 * True for a `RulesetValidationError` of any package (fast-lint's, the compat facade's, a function's
 * `FunctionOptionsError`): an `Error` with one of Spectral's codes and an array `path`.
 */
export const isValidationError = (
  error: unknown,
): error is Error & { readonly code: RulesetValidationErrorCode; readonly path: readonly string[] } =>
  error instanceof Error && CODES.has(String(Reflect.get(error, "code"))) && Array.isArray(Reflect.get(error, "path"))

/** The errors of an `AggregateError` (Spectral's `isAggregateError`), or undefined. */
export const aggregated = (error: unknown): readonly unknown[] | undefined => {
  if (!(error instanceof Error) || error.constructor.name !== "AggregateError") return undefined
  const errors: unknown = Reflect.get(error, "errors")
  return Array.isArray(errors) ? errors : undefined
}

/** spectral-core `toRulesetValidationError`: `path` prefixed; any other error a generic one at `prefix`. */
export const prefixed = (error: unknown, prefix: readonly string[]): RulesetValidationError => {
  if (isValidationError(error)) {
    const path = [...prefix, ...error.path.map(String)]
    return new RulesetValidationError(error.code, error.message, path)
  }
  const message = error instanceof Error ? error.message : String(error)
  return new RulesetValidationError("generic-validation-error", message, prefix)
}

/** spectral-core `wrapError` flattened: the errors a thrown value stands for, prefixed. */
export const wrapErrors = (error: unknown, prefix: readonly string[]): RulesetValidationError[] => {
  const inner = aggregated(error)
  return inner === undefined ? [prefixed(error, prefix)] : inner.map((item) => prefixed(item, prefix))
}

/** The same error located in the ruleset file (spectral-core `enrichWithLocation`). */
export const located = (error: RulesetValidationError, context: SourceContext | undefined): RulesetValidationError => {
  if (context === undefined || error.source !== undefined || error.range !== undefined) return error
  return new RulesetValidationError(error.code, error.message, error.path, {
    source: context.source,
    range: context.locate(error.path),
  })
}
