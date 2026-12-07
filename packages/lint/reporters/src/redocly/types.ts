// Public types of the Redocly dialect. Types only.

import type { JsonPath } from "@api-spec/lint-core"

/** Redocly CLI 2.87.0's `redocly lint --format` values. */
export type RedoclyFormatName =
  | "codeframe"
  | "stylish"
  | "json"
  | "checkstyle"
  | "codeclimate"
  | "summary"
  | "markdown"
  | "github-actions"
  | "junit"

/** Redocly's problem counts (`getTotals`): errors, warnings, and problems an ignore file suppressed. */
export interface RedoclyTotals {
  /** Problems of severity error. */
  readonly errors: number
  /** Every other problem (Redocly has no info or hint severity). */
  readonly warnings: number
  /** Problems an ignore file suppressed. */
  readonly ignored: number
}

/**
 * Options of `formatRedocly`. One options object (extension point, design §16.4.8): new optional fields are minor,
 * their default keeps the previous behaviour.
 */
export interface RedoclyFormatOptions {
  /** Base directory of the relative paths (Redocly: `process.cwd()`). Absent: absolute sources stay absolute. */
  readonly cwd?: string | undefined
  /** colorette's colours (`codeframe`, `stylish`, `summary`). Default false. */
  readonly color?: boolean | undefined
  /** `--max-problems`: problems shown after the sort by severity. Default 100, as Redocly's. */
  readonly maxProblems?: number | undefined
  /** The totals `json` and `markdown` print. Default: those of the results, nothing ignored. */
  readonly totals?: RedoclyTotals | undefined
  /** `json`'s `version` (Redocly prints its own). Default `"2.0"`, Redocly's default. */
  readonly version?: string | undefined
  /** The text of a source, for `codeframe` (and the end column of a range that ends at a line start). */
  readonly readSource?: ((source: string) => string | undefined) | undefined
  /**
   * Redocly's positions of a path in a source (its node in yaml-ast-parser's AST; `onKey`: the key's). Absent, or
   * undefined for a source: the positions of the result's range.
   */
  readonly locate?: ((source: string, path: JsonPath, onKey: boolean) => RedoclyPositions | undefined) | undefined
}

/** A start and an end, 1-based lines and columns (the end after the last character). */
export interface RedoclyPositions {
  /** The first line and column. */
  readonly start: { readonly line: number; readonly col: number }
  /** The line and the column after the last character. */
  readonly end: { readonly line: number; readonly col: number }
}

/** What `formatRedocly` writes: the output (Redocly's stdout) and its "more problems hidden" line (stderr). */
export interface RedoclyOutput {
  /** The formatted problems (Redocly's stdout). */
  readonly output: string
  /** The "more problems hidden" line (Redocly's stderr); `""` when `maxProblems` hid nothing. */
  readonly hidden: string
}
