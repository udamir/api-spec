// The ignore-file API of the area entry: the module that reads and writes ignore files is loaded only when there is a
// file to read or write, so a run without one never loads it.

import { errorMessage } from "../../core/index.ts"
import { defaultIO } from "../io.ts"
import type { IgnoreReadOptions } from "./index.ts"
import type { IgnoreFile, LintedDocument } from "./types.ts"

/** The name of the ignore file found next to the configuration file, else in the working directory. */
export const IGNORE_FILE = ".aspec-lint-ignore.yaml"

/** Reads an ignore file into exact suppressions; undefined when it does not exist. */
export const loadIgnoreFile = async (
  file: string,
  options: IgnoreReadOptions = {},
): Promise<IgnoreFile | undefined> => {
  let text: string
  try {
    text = await (options.io ?? defaultIO).readFile(file)
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ENOENT") return undefined
    return { file, entries: [], notes: [`not read: ${errorMessage(error)}`] }
  }
  return (await import("./index.ts")).parseIgnoreFile(file, text)
}

/**
 * The text of a generated ignore file: the entries of `previous` (the file's current text, if any), each linted
 * document's own entries replaced by the problems of its lint.
 */
export const ignoreFileText = async (
  file: string,
  previous: string | undefined,
  linted: readonly LintedDocument[],
): Promise<{ readonly text: string; readonly problems: number }> =>
  (await import("./index.ts")).generateIgnoreFile(file, previous, linted)
