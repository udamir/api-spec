// Types of imported ignore files (design 13 F8, 14 §14.5): a vendor's file of accepted problems, read into exact-pointer
// suppressions of `@api-spec/lint-core` whose rule names are alias-aware. Types only.

import type { ExactSuppression, JsonPath } from "@api-spec/lint-core"

/**
 * The ignore file formats fast-lint reads: Redocly's `.redocly.lint-ignore.yaml` and vacuum's `--ignore-file` (rule id
 * → JSONPaths, for every document: its entries have `file` and `source` `"*"` and pointers as vacuum's JSONPaths).
 */
export type IgnoreFormat = "redocly" | "vacuum"

/** One entry of an ignore file: the results of `rule` at exactly `pointer` in `source`. */
export interface IgnoreEntry {
  /** The ignore file it is written in. */
  readonly ignoreFile: string
  /** The document as the file names it (relative to the ignore file's directory, or a URL). */
  readonly file: string
  /** The document resolved: an absolute path or a URL, as results name their `source`. */
  readonly source: string
  /** The rule id as written (the vendor's id). */
  readonly rule: string
  /** The pointer as written (Redocly's `#/paths/~1pets/get/summary`, `#/` for the root). */
  readonly pointer: string
  /** The suppression it applies: the written id and the catalog rules it names, at `source` and the pointer's path. */
  readonly suppression: ExactSuppression
}

/** An ignore file read. */
export interface IgnoreFile {
  readonly file: string
  readonly format: IgnoreFormat
  readonly entries: readonly IgnoreEntry[]
  /** What could not be read (a syntax error, entries of the wrong shape), one line each. */
  readonly notes: readonly string[]
}

/** A problem written to a generated ignore file: its rule (result code), file and path. */
export interface IgnoredProblem {
  readonly code: string
  /** The file the problem is in (absolute path or URL); problems without one are not written. */
  readonly source?: string | undefined
  readonly path: JsonPath
}

/** The problems of one linted document (Redocly replaces a document's entries when it lints it again). */
export interface LintedDocument {
  /** The entry document, absolute. */
  readonly document: string
  readonly problems: readonly IgnoredProblem[]
}
