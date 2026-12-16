// `aspec lint migrate` (STATUS stage M): tool configurations to an `aspec-lint.yaml` that imports them unchanged with
// their dialects, so their tools keep running them. Loaded on first use (`./lazy.ts`).

import { access, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { AspecLintError } from "../../core/index.ts"
import { defaultIO, type LoaderIO } from "../io.ts"
import { importEntry, relativePath } from "./paths.ts"
import { renderConfig, type MigrationConfig } from "./render.ts"
import { migrationIgnoreFiles, migrationSources } from "./sources.ts"
import type { MigrateOptions, MigrationResult, MigrationSource, NameTool } from "./types.ts"

const configOf = (
  cwd: string,
  sources: readonly MigrationSource[],
  ignoreFiles: readonly string[],
  nameTool: NameTool,
): MigrationConfig => ({
  import: sources.map((source) => importEntry(source, cwd, nameTool)),
  ...(ignoreFiles.length === 0 ? {} : { ignoreFiles: ignoreFiles.map((file) => relativePath(cwd, file)) }),
})

const headerOf = (sources: readonly MigrationSource[], cwd: string): string[] => [
  `aspec lint configuration migrated from ${sources.map((source) => relativePath(cwd, source.file)).join(", ")} by \`aspec lint migrate\`.`,
  "The imported files run unchanged, each by its own tool.",
  "`aspec lint migrate --native` converts their rules to native ones.",
]

const writeConfig = async (file: string, text: string, overwrite: boolean): Promise<void> => {
  if (!overwrite) {
    const exists = await access(file).then(
      () => true,
      () => false,
    )
    if (exists) throw new AspecLintError("unsupported-input", `${file} exists: remove it or allow overwriting`)
  }
  await writeFile(file, text)
}

/** Migrates the tool configuration of `options.cwd` (or `options.files`) to an `aspec-lint.yaml`. */
export const migrateConfiguration = async (options: MigrateOptions = {}): Promise<MigrationResult> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const io: LoaderIO = { ...defaultIO, ...options.io }
  const { toolOfImportName } = await import("../../vendors/index.ts")
  const sources = await migrationSources(cwd, options, io, toolOfImportName)
  const ignoreFiles = migrationIgnoreFiles(cwd, options)
  const config = configOf(cwd, sources, ignoreFiles, toolOfImportName)
  const text = renderConfig(config, headerOf(sources, cwd))
  const file = join(cwd, "aspec-lint.yaml")
  if (options.write === true) await writeConfig(file, text, options.overwrite === true)
  return { file, config, text, sources, ignoreFiles, written: options.write === true }
}
