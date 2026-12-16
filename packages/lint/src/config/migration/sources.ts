// What `aspec lint migrate` migrates: the tool configuration files (given, else those discovery finds; a dialect that
// discovery never finds needs its file given) with their dialects, and the ignore files given (a tool's own ignore file
// stays the tool's: it reads it when it runs the imported file).

import { resolve } from "node:path"
import { AspecLintError } from "../../core/index.ts"
import { findVendorFiles } from "../discover.ts"
import type { LoaderIO } from "../io.ts"
import type { MigrateOptions, MigrationDialect, MigrationSource, NameTool } from "./types.ts"

/** The dialect of a file by its name: a tool's configuration file by its tool, any other file as a ruleset of rules. */
const dialectOf = (file: string, nameTool: NameTool): MigrationDialect =>
  nameTool(file) === "redocly" ? "redocly" : "spectral"

const notFound = (message: string): AspecLintError => new AspecLintError("ruleset-not-found", message)

/** The tool configuration files of `cwd` that `from` selects. */
const discovered = async (
  cwd: string,
  from: MigrationDialect | "auto",
  nameTool: NameTool,
): Promise<MigrationSource[]> => {
  if (from === "vacuum") throw notFound("vacuum rulesets are not discovered: give the ruleset file")
  const sources = (await findVendorFiles(cwd)).map((file): MigrationSource => ({
    file,
    dialect: dialectOf(file, nameTool),
  }))
  const selected = sources.filter((source) => from === "auto" || source.dialect === from)
  if (selected.length === 0) {
    const what = from === "auto" ? "Spectral or Redocly" : from === "spectral" ? "Spectral" : "Redocly"
    throw notFound(`no ${what} configuration found in ${cwd}`)
  }
  return selected
}

const exists = async (file: string, io: LoaderIO): Promise<boolean> => {
  try {
    await io.readFile(file)
    return true
  } catch {
    return false
  }
}

/** The tool configuration files to migrate (`cwd`: absolute), with their dialects; a given file that cannot be read rejects. */
export const migrationSources = async (
  cwd: string,
  options: MigrateOptions,
  io: LoaderIO,
  nameTool: NameTool,
): Promise<MigrationSource[]> => {
  const from = options.from ?? "auto"
  const given = (options.files ?? []).map((file) => resolve(cwd, file))
  for (const file of given) if (!(await exists(file, io))) throw notFound(`${file} cannot be read`)
  const sources =
    given.length === 0
      ? await discovered(cwd, from, nameTool)
      : given.map((file) => ({ file, dialect: from === "auto" ? dialectOf(file, nameTool) : from }))
  if (sources.length > 1 && sources.some((source) => source.dialect === "vacuum"))
    throw new AspecLintError("unsupported-input", "a vacuum ruleset is migrated on its own")
  return sources
}

/** The ignore files to name (absolute): those given; none by default. */
export const migrationIgnoreFiles = (cwd: string, options: MigrateOptions): string[] =>
  (options.ignoreFiles ?? []).map((file) => resolve(cwd, file))
