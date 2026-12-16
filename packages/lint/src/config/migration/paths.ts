// Paths as the migrated `aspec-lint.yaml` writes them: relative to its directory with `/` separators (URLs as they
// are), and `import:` entries by name where the file name tells the dialect, else `{ file, dialect }`.

import { relative, sep } from "node:path"
import type { MigrationSource, NameTool } from "./types.ts"

/** `file` relative to `cwd`, with `/` separators; a URL unchanged. */
export const relativePath = (cwd: string, file: string): string =>
  /^https?:/i.test(file) ? file : relative(cwd, file).split(sep).join("/")

/** The `import:` entry of a source: its path alone when its name tells its tool (`nameTool`). */
export const importEntry = (
  source: MigrationSource,
  cwd: string,
  nameTool: NameTool,
): string | { file: string; dialect: string } => {
  const file = relativePath(cwd, source.file)
  return nameTool(source.file) === source.dialect ? file : { file, dialect: source.dialect }
}
