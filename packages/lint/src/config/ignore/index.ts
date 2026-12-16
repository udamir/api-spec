// The linter's ignore file (`.aspec-lint-ignore.yaml`): read into exact suppressions, and generated from results.
// Loaded on first use (`./lazy.ts`).

import { AspecLintError } from "../../core/index.ts"
import { readIgnoreFile } from "./read.ts"
import type { IgnoreFile, LintedDocument } from "./types.ts"
import { writeIgnoreFile } from "./write.ts"

export interface IgnoreReadOptions {
  /** How the file is read (default: the file system). */
  readonly io?: { readonly readFile: (file: string) => Promise<string> }
}

/** An ignore file's text read: its entries, with notes for a syntax error or entries of another shape. */
export const parseIgnoreFile = (file: string, text: string): IgnoreFile => readIgnoreFile(file, text)

/**
 * The text of `file` with every linted document's entries replaced by the problems of its lint, the entries of other
 * documents kept (`previous`: the file's current text, if any). A previous text that cannot be read whole rejects with
 * `unsupported-input`, so a generation never drops what it could not read. Returns the text and the problems written.
 */
export const generateIgnoreFile = (
  file: string,
  previous: string | undefined,
  linted: readonly LintedDocument[],
): { readonly text: string; readonly problems: number } => {
  const read = previous === undefined ? undefined : readIgnoreFile(file, previous)
  const [note] = read?.notes ?? []
  if (note !== undefined)
    throw new AspecLintError("unsupported-input", `${file} is not regenerated: fix what cannot be read first (${note})`)
  return writeIgnoreFile(file, read, linted)
}

export type * from "./types.ts"
