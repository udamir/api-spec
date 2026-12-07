// The ignore-file API of the package entry: the module that parses and writes ignore files is loaded only when there is
// a file to parse or write, so a run without one never loads it (or the catalog its rule ids map through).

import { errorMessage } from "../../core/index.ts"
import { defaultIO } from "../io.ts"
import type { IgnoreReadOptions } from "./index.ts"
import type { IgnoreFile, LintedDocument } from "./types.ts"

/** The name Redocly reads next to its configuration file (or in the working directory without one). */
export const REDOCLY_IGNORE_FILE = ".redocly.lint-ignore.yaml"

/**
 * Reads an ignore file into exact-pointer suppressions with alias-aware rule names; undefined when it does not exist.
 * Redocly's `.redocly.lint-ignore.yaml` format (`file → rule id → [pointers]`).
 */
export const loadIgnoreFile = async (
  file: string,
  options: IgnoreReadOptions = {},
): Promise<IgnoreFile | undefined> => {
  let text: string
  try {
    text = await (options.io ?? defaultIO).readFile(file)
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ENOENT") return undefined
    return { file, format: "redocly", entries: [], notes: [`not read: ${errorMessage(error)}`] }
  }
  return (await import("./index.ts")).parseIgnoreFile(file, text, options)
}

/**
 * The text of a generated ignore file (Redocly's `--generate-ignore-file`): the entries of `previous` (the file's
 * current text, if any), each linted document's own entries replaced by the problems of its lint.
 */
export const ignoreFileText = async (
  file: string,
  previous: string | undefined,
  linted: readonly LintedDocument[],
): Promise<{ readonly text: string; readonly problems: number }> =>
  (await import("./index.ts")).generateIgnoreFile(file, previous, linted)
