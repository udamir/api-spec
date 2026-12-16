// Errors of a configuration file: what is wrong with one value (a code and a message), the path of the value in the
// file, and the file and range when they are known. A loader collects them and rejects with all of them at once.

import type { JsonPath, Range } from "../core/index.ts"

/**
 * What is wrong: the file is not valid YAML or JSON (`invalid-syntax`), a top-level member (`invalid-configuration`),
 * a rule definition or setting (`invalid-rule`), an `extends` entry (`invalid-extends`), an `apis` or `overrides`
 * entry (`invalid-scope`), a severity (`invalid-severity`) or a format name (`invalid-format`).
 */
export type ConfigErrorCode =
  | "invalid-syntax"
  | "invalid-configuration"
  | "invalid-rule"
  | "invalid-extends"
  | "invalid-scope"
  | "invalid-severity"
  | "invalid-format"

/** The file an error is in and its range there. */
export interface ErrorLocation {
  readonly source?: string | undefined
  readonly range?: Range | undefined
}

/** One invalid value of a configuration file. */
export class ConfigError extends Error {
  readonly code: ConfigErrorCode
  /** The path of the value in the file (keys and indexes as strings). */
  readonly path: readonly string[]
  /** The file, when known. */
  readonly source: string | undefined
  /** The value's range in the file, when known. */
  readonly range: Range | undefined

  constructor(code: ConfigErrorCode, message: string, path: readonly string[], location: ErrorLocation = {}) {
    super(message)
    this.name = "ConfigError"
    this.code = code
    this.path = [...path]
    this.source = location.source
    this.range = location.range
  }
}

/** A configuration file read: its name and the range of the value at a path. */
export interface SourceContext {
  readonly source: string
  locate(path: JsonPath): Range | undefined
}

/** The error placed in `context`'s file at its path; an error that already names a file or a range is kept. */
export const located = (error: ConfigError, context: SourceContext | undefined): ConfigError => {
  if (context === undefined || error.source !== undefined || error.range !== undefined) return error
  return new ConfigError(error.code, error.message, error.path, {
    source: context.source,
    range: context.locate(error.path),
  })
}
