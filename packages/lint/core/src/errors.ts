// The error type that crosses package boundaries: a stable code plus a message for people.

export type ErrorCode =
  | "ruleset-invalid"
  | "ruleset-not-found"
  | "document-unreadable"
  | "unsupported-input"
  | "function-error"
  | "aborted"
  | "internal"

export class FastLintError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "FastLintError"
    this.code = code
  }
}

/** Message of any thrown value. */
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))
