// Types of the linter's ignore file: accepted results by document, rule and JSON Pointer, read into exact suppressions
// of `src/core`. Types only.

import type { ExactSuppression, JsonPath } from "../../core/index.ts"

/** One entry of an ignore file: the results of `rule` at exactly `pointer` in `source`. */
export interface IgnoreEntry {
  /** The ignore file it is written in. */
  readonly ignoreFile: string
  /** The document as the file names it (relative to the ignore file's directory, or a URL). */
  readonly file: string
  /** The document resolved: an absolute path or a URL, as results name their `source`. */
  readonly source: string
  /** The rule as written: a result code, or `<tool>:<code>` for the results of one external tool. */
  readonly rule: string
  /** The pointer as written: a JSON Pointer in URI fragment form (`#/paths/~1pets/get`, `#` for the root). */
  readonly pointer: string
  /** The suppression it applies: `rule` at `source` and the pointer's path. */
  readonly suppression: ExactSuppression
}

/** An ignore file read. */
export interface IgnoreFile {
  readonly file: string
  readonly entries: readonly IgnoreEntry[]
  /** What could not be read (a syntax error, entries of the wrong shape), one line each. */
  readonly notes: readonly string[]
}

/** A result written to a generated ignore file: its code, the tool that reported it, its file and path. */
export interface IgnoredProblem {
  readonly code: string
  /** The external tool that reported it; absent for the native rules. */
  readonly tool?: string | undefined
  /** The file the problem is in (absolute path or URL); problems without one are not written. */
  readonly source?: string | undefined
  readonly path: JsonPath
}

/** The problems of one linted document: a generated file replaces that document's entries with them. */
export interface LintedDocument {
  /** The entry document, absolute. */
  readonly document: string
  readonly problems: readonly IgnoredProblem[]
}
