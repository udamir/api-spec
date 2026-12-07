// Paths as the migrated `fast-lint.yaml` writes them: relative to its directory with `/` separators (URLs as they
// are), and `import:` entries by name where the file name tells the dialect, else `{ file, dialect }`.

import { relative, sep } from "node:path"
import { dialectOfFile } from "@api-spec/lint-rulesets"
import type { MigrationSource } from "./types.ts"

/** `file` relative to `cwd`, with `/` separators; a URL unchanged. */
export const relativePath = (cwd: string, file: string): string =>
  /^https?:/i.test(file) ? file : relative(cwd, file).split(sep).join("/")

/** The `import:` entry of a source. */
export const importEntry = (source: MigrationSource, cwd: string): string | { file: string; dialect: string } => {
  const file = relativePath(cwd, source.file)
  return dialectOfFile(source.file) === source.dialect ? file : { file, dialect: source.dialect }
}
