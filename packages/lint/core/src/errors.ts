// The error type that crosses package boundaries: a stable code plus a message for people.

import type { FunctionOptionsErrorShape } from "./ruleset-types.ts"

/**
 * What failed: `ruleset-invalid` (a configuration or ruleset that does not load), `ruleset-not-found` (a named ruleset,
 * extended file or module that does not exist, or no ruleset for a document when `defaults` is false),
 * `document-unreadable` (an input file that cannot be read), `unsupported-input` (an input or option value the linter
 * does not accept), `function-error` (reserved for a failing rule function; no run throws it today), `aborted` (the
 * run's `signal` aborted), `internal` (a defect of the linter). A closed set: a new code is a major change (design
 * §16.4.8).
 */
export type ErrorCode =
  | "ruleset-invalid"
  | "ruleset-not-found"
  | "document-unreadable"
  | "unsupported-input"
  | "function-error"
  | "aborted"
  | "internal"

/** The error every `@api-spec/lint` API rejects or throws with: a stable `code` and a message for people. */
export class AspecLintError extends Error {
  /** What failed (stable across releases; the message is not). */
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "AspecLintError"
    this.code = code
  }
}

/** Message of any thrown value. */
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** True for an invalid-option error of a rule function (`FunctionOptionsErrorShape`), whichever package threw it. */
export const isFunctionOptionsError = (error: unknown): error is FunctionOptionsErrorShape =>
  error instanceof Error &&
  Reflect.get(error, "code") === "invalid-function-options" &&
  Array.isArray(Reflect.get(error, "path"))
