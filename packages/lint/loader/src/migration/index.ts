// `aspec lint migrate` (STATUS stage M): vendor configurations to a `aspec-lint.yaml`. By default the file imports the
// vendor files with their dialects (one file alone loads unchanged, `ImportedRuleset`; several keep discovery's merge,
// the rules they set differently written natively at the stricter severity as D-55 runs them), so results stay the
// vendor configuration's. `native`: the catalog rules a native implementation covers are set by canonical id
// (`./native.ts`), the rest stays with the imported vendor files. Loaded on first use (`./lazy.ts`).

import { access, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { coreFunctions } from "@api-spec/lint-functions"
import type { Rule } from "@api-spec/lint-core"
import { loadCatalog, spectralImplementation } from "@api-spec/lint-rulesets"
import { AspecLintError, isPlainObject } from "@api-spec/lint-core"
import { defaultBuiltins } from "../builtins.ts"
import type { LoadedRuleset } from "../definition/compile.ts"
import { defaultIO, type LoaderIO } from "../io.ts"
import { LayeredRuleset } from "../layers/loaded.ts"
import type { ConfigReport, ReportRule } from "../layers/report.ts"
import {
  describeConfiguration,
  implementationsOf,
  loadVendorFiles,
  nativeLoadOptions,
  type LoadOptions,
} from "../load.ts"
import { loadVendor } from "../native/sole-import.ts"
import { readData } from "./data.ts"
import { customFunctions, nativeMigrations, type NativeContext } from "./native.ts"
import { importEntry, relativePath } from "./paths.ts"
import { renderConfig, type MigrationConfig } from "./render.ts"
import { scopedNames, type Scoped } from "./scoped.ts"
import { graphqlSettingCheck, migrateEslint } from "./eslint.ts"
import { migrationIgnoreFiles, migrationSources } from "./sources.ts"
import type { CustomRuleMigration, MigrateOptions, MigrationResult, MigrationSource, RuleMigration } from "./types.ts"

/** The vendor configuration as fast-lint runs it today: one file by its front end, several merged without an order. */
const loadOriginal = async (sources: readonly MigrationSource[], io: LoaderIO, options: LoadOptions) => {
  const [only] = sources
  if (sources.length === 1 && only !== undefined)
    return loadVendor({ file: only.file, dialect: only.dialect }, only.file, nativeLoadOptions(io, options))
  return loadVendorFiles(
    sources.map((source) => source.file),
    options,
  )
}

/** The IR rules of each configuration file (a merged configuration's layers, else the one ruleset). */
const rulesByFile = (loaded: LoadedRuleset, sources: readonly MigrationSource[]): Map<string, Record<string, Rule>> =>
  loaded instanceof LayeredRuleset
    ? new Map(loaded.layers.map((layer) => [layer.file, { ...layer.view(null, []).rules }]))
    : new Map(sources.map((source) => [source.file, { ...loaded.ruleset.rules }]))

const fingerprint = (rule: Rule | undefined): string =>
  rule?.type === "spectral"
    ? JSON.stringify([
        rule.given.map((target) => target.expressions),
        rule.then.map((clause) => [clause.field ?? null, clause.functionName, clause.functionOptions ?? null]),
      ])
    : ""

/** True when a Spectral file's rule `id` is not the built-in Spectral rule of that id (the file defines it). */
const redefinedIn =
  (rules: Map<string, Record<string, Rule>>, sources: readonly MigrationSource[], builtins: readonly Rule[][]) =>
  (layer: string, id: string): boolean => {
    if (sources.find((source) => source.file === layer)?.dialect !== "spectral") return false
    const builtin = builtins.map((list) => list.find((rule) => rule.name === id)).find((rule) => rule !== undefined)
    return fingerprint(rules.get(layer)?.[id]) !== fingerprint(builtin)
  }

const scopedIn =
  (scoped: ReadonlyMap<string, Scoped>) =>
  (layer: string, id: string): boolean => {
    const names = scoped.get(layer)
    return names === "all" || names?.has(id) === true
  }

/** Whether each source sets rules per document. */
const scopesOf = async (loaded: LoadedRuleset, sources: readonly MigrationSource[], io: LoaderIO) => {
  const scoped = new Map<string, Scoped>()
  for (const source of sources) {
    const layer = loaded instanceof LayeredRuleset ? loaded.layers.find((item) => item.file === source.file) : undefined
    scoped.set(source.file, await scopedNames(source, layer?.scoped ?? loaded.hasOverrides, io))
  }
  return scoped
}

const nativeContext = async (
  loaded: LoadedRuleset,
  sources: readonly MigrationSource[],
  io: LoaderIO,
  options: LoadOptions,
): Promise<NativeContext> => {
  const builtins = options.builtins ?? (await defaultBuiltins())
  const catalog = options.catalog ?? (await loadCatalog())
  const { nativeRules } = await import("@api-spec/lint-functions/native")
  return {
    rules: catalog.rules,
    providers: [spectralImplementation(builtins), ...(await implementationsOf(options))],
    registry: nativeRules,
    dialects: new Map(sources.map((source) => [source.file, source.dialect])),
    redefined: redefinedIn(
      rulesByFile(loaded, sources),
      sources,
      Object.values(builtins).map((ruleset) => Object.values(ruleset.rules)),
    ),
    scoped: scopedIn(await scopesOf(loaded, sources, io)),
  }
}

const CORE = new Set(Object.keys(coreFunctions))

/** The rule definitions a YAML or JSON vendor file writes, by file. */
const writtenRules = async (sources: readonly MigrationSource[], io: LoaderIO): Promise<Map<string, unknown>> => {
  const written = new Map<string, unknown>()
  for (const source of sources) written.set(source.file, (await readData(source.file, io))?.["rules"])
  return written
}

/** The rules outside the catalog, with the custom functions of Spectral ones. */
const customRules = async (
  report: ConfigReport,
  loaded: LoadedRuleset,
  sources: readonly MigrationSource[],
  io: LoaderIO,
): Promise<CustomRuleMigration[]> => {
  const rules = rulesByFile(loaded, sources)
  const written = await writtenRules(sources, io)
  return report.custom.map(({ name, layer }): CustomRuleMigration => {
    const rule = rules.get(layer)?.[name]
    const definitions = written.get(layer)
    const definition = isPlainObject(definitions) ? definitions[name] : undefined
    return { name, file: layer, functions: rule?.type === "spectral" ? customFunctions(rule, CORE, definition) : [] }
  })
}

/** The cells several vendor files set differently, as discovery runs them: natively at the stricter severity (D-55). */
const conflictSettings = (report: ConfigReport): Record<string, unknown> => {
  const settings: Record<string, unknown> = {}
  // the native rule once, at the stricter severity, with its native defaults (D-55): a canonical id's setting
  for (const item of report.rules.filter((rule) => rule.decision === "native"))
    settings[item.rule] = item.winner.severity
  return settings
}

const nativeSettings = (rules: readonly RuleMigration[]): Record<string, unknown> =>
  Object.fromEntries(
    rules.flatMap((rule) =>
      rule.native ? [[rule.rule, rule.setting.options === undefined ? rule.setting.severity : rule.setting]] : [],
    ),
  )

interface Parts {
  readonly cwd: string
  readonly sources: readonly MigrationSource[]
  readonly ignoreFiles: readonly string[]
  readonly rules: Readonly<Record<string, unknown>>
}

const configOf = ({ cwd, sources, ignoreFiles, rules }: Parts): MigrationConfig => ({
  import: sources.map((source) => importEntry(source, cwd)),
  ...(Object.keys(rules).length === 0 ? {} : { rules }),
  ...(ignoreFiles.length === 0 ? {} : { ignoreFiles: ignoreFiles.map((file) => relativePath(cwd, file)) }),
})

const headerOf = (native: boolean, sources: readonly MigrationSource[], cwd: string, vendorOnly: number): string[] => {
  const from = sources.map((source) => relativePath(cwd, source.file)).join(", ")
  if (!native)
    return [
      `aspec lint configuration migrated from ${from} by \`aspec lint migrate\`.`,
      "The vendor files are imported with their own semantics, so results stay the same.",
      "`aspec lint migrate --native` moves the rules aspec lint implements natively into this file.",
    ]
  return [
    `aspec lint configuration migrated from ${from} by \`aspec lint migrate --native\`.`,
    "The rules below run aspec lint's native implementations, with the vendor's behaviour kept as options.",
    `The import keeps custom rules and ${String(vendorOnly)} rules without a native equivalent, with the vendor's semantics.`,
  ]
}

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

/** An ESLint configuration's graphql-eslint settings, each checked against the catalog and the GraphQL rules. */
const migrateFromEslint = async (
  cwd: string,
  sources: readonly MigrationSource[],
  io: LoaderIO,
  options: MigrateOptions,
): Promise<MigrationResult> => {
  const catalog = options.loader?.catalog ?? (await loadCatalog())
  const { graphqlRules } = await import("@api-spec/lint-functions/graphql")
  const result = await migrateEslint({ cwd, sources, io, check: graphqlSettingCheck(catalog, graphqlRules) })
  if (options.write === true) await writeConfig(result.file, result.text, options.overwrite === true)
  return { ...result, written: options.write === true }
}

/** A migration with what the converter reads besides its result: the IR rules of each vendor file. */
export interface MigrationWithRules {
  readonly result: MigrationResult
  /** The IR rules of each vendor file (empty for an ESLint configuration, which aspec lint does not run). */
  readonly rules: ReadonlyMap<string, Readonly<Record<string, Rule>>>
  /** The catalog rules the vendor files set, each with its winning setting (`config print`'s rules). */
  readonly catalog: readonly ReportRule[]
  /** True when a vendor file sets the rule per document (Spectral `overrides`, Redocly `apis`). */
  readonly scoped: (file: string, rule: string) => boolean
}

/** Migrates the vendor configuration of `options.cwd` (or `options.files`) to a `aspec-lint.yaml`. */
export const migrateConfiguration = async (options: MigrateOptions = {}): Promise<MigrationResult> =>
  (await migrateWithRules(options)).result

/** `migrateConfiguration`, with the IR rules of each vendor file (`aspec lint convert`). */
export const migrateWithRules = async (options: MigrateOptions = {}): Promise<MigrationWithRules> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const loader = options.loader ?? {}
  const io: LoaderIO = { ...defaultIO, ...loader.io }
  const sources = await migrationSources(options, io)
  if (sources.some((source) => source.dialect === "eslint"))
    return {
      result: await migrateFromEslint(cwd, sources, io, options),
      rules: new Map(),
      catalog: [],
      scoped: () => false,
    }
  const ignoreFiles = await migrationIgnoreFiles(options, sources, io)
  const loaded = await loadOriginal(sources, io, loader)
  const report = await describeConfiguration(loaded, loader)
  const native = options.native === true
  const rules = native ? nativeMigrations(await nativeContext(loaded, sources, io, loader), report.rules) : []
  const settings = native ? { ...conflictSettings(report), ...nativeSettings(rules) } : conflictSettings(report)
  const config = configOf({ cwd, sources, ignoreFiles, rules: settings })
  const vendorOnly = rules.filter((rule) => !rule.native).length
  const text = renderConfig(config, headerOf(native, sources, cwd, vendorOnly))
  const file = join(cwd, "aspec-lint.yaml")
  if (options.write === true) await writeConfig(file, text, options.overwrite === true)
  const custom = await customRules(report, loaded, sources, io)
  const conflicts = Object.keys(conflictSettings(report)).length
  const notes = [
    ...(conflicts === 0
      ? []
      : [
          `${String(conflicts)} rules set differently by the vendor files run natively at the stricter severity (D-55)`,
        ]),
    ...(loaded.notes ?? []),
  ]
  const result = { file, config, text, sources, ignoreFiles, rules, custom, notes, written: options.write === true }
  const scoped = scopedIn(await scopesOf(loaded, sources, io))
  return { result, rules: rulesByFile(loaded, sources), catalog: report.rules, scoped }
}
