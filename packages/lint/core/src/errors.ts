// The error type that crosses package boundaries: a stable code plus a message for people.

import type { FunctionOptionsErrorShape } from "./ruleset-types.ts"

export type ErrorCode =
  | "ruleset-invalid"
  | "ruleset-not-found"
  | "document-unreadable"
  | "unsupported-input"
  | "function-error"
  | "aborted"
  | "internal"

export class AspecLintError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "AspecLintError"
    this.code = code
  }
}

/** @deprecated Renamed to `AspecLintError` (the same class); this alias will be removed in a later major version. */
export const FastLintError = AspecLintError
/** @deprecated Renamed to `AspecLintError`. */
export type FastLintError = AspecLintError

/** Message of any thrown value. */
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** True for an invalid-option error of a rule function (`FunctionOptionsErrorShape`), whichever package threw it. */
export const isFunctionOptionsError = (error: unknown): error is FunctionOptionsErrorShape =>
  error instanceof Error &&
  Reflect.get(error, "code") === "invalid-function-options" &&
  Array.isArray(Reflect.get(error, "path"))
