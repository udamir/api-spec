// What `fast-lint migrate` migrates: the vendor files (given, else the `.spectral.*` file and `redocly.yaml` found as
// fast-lint discovers them; vacuum rulesets are never discovered, D-58) with their dialects, and the ignore files.

import { dirname, extname, join, resolve } from "node:path"
import { parseJson, parseYaml } from "@aspec/lint-adapters"
import { AspecLintError } from "@aspec/lint-core"
import { dialectOfFile } from "@aspec/lint-rulesets"
import { findVendorFiles } from "../discover.ts"
import { REDOCLY_IGNORE_FILE } from "../ignore/lazy.ts"
import type { LoaderIO } from "../io.ts"
import { isVacuumRuleset } from "../vacuum/detect.ts"
import type { MigrateOptions, MigrationDialect, MigrationSource } from "./types.ts"

const DATA = /\.(?:json|ya?ml)$/i

/** The dialect of a given file: by name (`.spectral.*`, `redocly.yaml`), else a vacuum ruleset by content, else Spectral. */
const dialectOf = async (file: string, io: LoaderIO): Promise<MigrationDialect> => {
  const named = dialectOfFile(file)
  if (named === "redocly" || named === "spectral") return named
  if (!DATA.test(file)) return "spectral"
  const text = await io.readFile(file)
  const data = extname(file).toLowerCase() === ".json" ? parseJson(text, file).data : parseYaml(text, file).data
  return isVacuumRuleset(data) ? "vacuum" : "spectral"
}

const notFound = (message: string): AspecLintError => new AspecLintError("ruleset-not-found", message)

/** The vendor files of `cwd` that `from` selects. */
const discovered = async (cwd: string, from: MigrationDialect | "auto"): Promise<MigrationSource[]> => {
  if (from === "vacuum") throw notFound("vacuum rulesets are not discovered: give the ruleset file")
  const sources = (await findVendorFiles(cwd)).map((file): MigrationSource => ({
    file,
    dialect: dialectOfFile(file) === "redocly" ? "redocly" : "spectral",
  }))
  const selected = sources.filter((source) => from === "auto" || source.dialect === from)
  if (selected.length === 0) {
    const what = from === "auto" ? "Spectral or Redocly" : from === "spectral" ? "Spectral" : "Redocly"
    throw notFound(`no ${what} configuration found in ${cwd}`)
  }
  return selected
}

/** The vendor files to migrate, with their dialects. */
export const migrationSources = async (options: MigrateOptions, io: LoaderIO): Promise<MigrationSource[]> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const from = options.from ?? "auto"
  const given = (options.files ?? []).map((file) => resolve(cwd, file))
  const sources =
    given.length === 0
      ? await discovered(cwd, from)
      : await Promise.all(
          given.map(async (file) => ({ file, dialect: from === "auto" ? await dialectOf(file, io) : from })),
        )
  if (sources.length > 1 && sources.some((source) => source.dialect === "vacuum"))
    throw new AspecLintError("unsupported-input", "a vacuum ruleset is migrated on its own")
  return sources
}

const exists = async (file: string, io: LoaderIO): Promise<boolean> => {
  try {
    await io.readFile(file)
    return true
  } catch {
    return false
  }
}

/** The ignore files to name: those given, else the `.redocly.lint-ignore.yaml` next to each `redocly.yaml`. */
export const migrationIgnoreFiles = async (
  options: MigrateOptions,
  sources: readonly MigrationSource[],
  io: LoaderIO,
): Promise<string[]> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  if (options.ignoreFiles !== undefined) return options.ignoreFiles.map((file) => resolve(cwd, file))
  const candidates = sources
    .filter((source) => source.dialect === "redocly")
    .map((source) => join(dirname(source.file), REDOCLY_IGNORE_FILE))
  const found: string[] = []
  for (const file of new Set(candidates)) if (await exists(file, io)) found.push(file)
  return found
}
