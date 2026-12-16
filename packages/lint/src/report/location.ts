// Where a result is: the printed path of its source, its 1-based position, the JSON pointer of its path.

import { isAbsolute, relative, sep } from "node:path"
import { pathToFileURL } from "node:url"
import type { JsonPath, LintResult } from "../core/index.ts"

/** The name printed for a result without a source (a document linted from text). */
export const NO_SOURCE = "<input>"

/** A URL: a scheme followed by `://` (a Windows drive letter is not one). */
const URL_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i

const isUrl = (source: string): boolean => URL_PATTERN.test(source)

/** Separators of the platform as `/`. */
const posix = (path: string): string => path.split(sep).join("/")

/**
 * The path a format prints for a source: a URL as it is; an absolute file path relative to `cwd` when one is given; any
 * other path as it is. File paths use `/`.
 */
export const displayPath = (source: string, cwd: string | undefined): string => {
  if (isUrl(source)) return source
  if (cwd !== undefined && isAbsolute(source)) return posix(relative(cwd, source)) || "."
  return posix(source)
}

/** The printed path of a result's source, `<input>` when it has none. */
export const resultPath = (result: LintResult, cwd: string | undefined): string =>
  result.source === undefined ? NO_SOURCE : displayPath(result.source, cwd)

/**
 * A source as a URI reference: a URL as it is; an absolute file path without `cwd` (or outside the platform's notion of
 * relative) as a `file:` URL; a relative path with each segment percent-encoded.
 */
export const sourceUri = (source: string, cwd: string | undefined): string => {
  if (isUrl(source)) return source
  const path = displayPath(source, cwd)
  if (isAbsolute(path)) return pathToFileURL(path).href
  return path.split("/").map(encodeURIComponent).join("/")
}

/** The 1-based line of the start of a result. */
export const startLine = (result: LintResult): number => result.range.start.line + 1

/** The 1-based column of the start of a result (UTF-16 code units). */
export const startColumn = (result: LintResult): number => result.range.start.character + 1

/** `line:column` of the start of a result, 1-based. */
export const position = (result: LintResult): string => `${startLine(result)}:${startColumn(result)}`

/** The JSON pointer (RFC 6901) of a path: `""` for the root, `~` as `~0` and `/` as `~1` in each segment. */
export const pointer = (path: JsonPath): string =>
  path.map((segment) => `/${String(segment).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("")
