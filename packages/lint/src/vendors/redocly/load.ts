// Loads a Redocly configuration with Redocly's own package: a `redocly.yaml` (its `extends`, rules, configurable rules,
// plugins, `apis` and its ignore file, all read by Redocly), or presets extended by an `aspec-lint.yaml` with rule
// settings. References are resolved by Redocly with a resolver that refuses remote documents.

import { dirname, resolve } from "node:path"
import { AspecLintError, getProp, isPlainObject, isString } from "../../core/index.ts"
import type { ToolConfig, ToolIO } from "../contract.ts"
import { loadPackages, type ToolPackage } from "../io.ts"

export const REDOCLY_PACKAGES: readonly ToolPackage[] = [{ name: "@redocly/openapi-core", majors: [2] }]

/** A loaded configuration (Redocly's `Config`), used only through the package's functions and its `forAlias`. */
export interface RedoclyConfig {
  readonly resolvedConfig: unknown
  forAlias(alias?: string): RedoclyConfig
  addProblemToIgnore(problem: unknown): unknown
}

/** What the runner uses of the package (typed from its declarations). */
export interface RedoclyModules {
  readonly BaseResolver: new (config: unknown) => unknown
  readonly loadConfig: (options: { configPath: string; externalRefResolver: unknown }) => Promise<RedoclyConfig>
  readonly createConfig: (
    config: Readonly<Record<string, unknown>>,
    options: { configPath?: string; externalRefResolver: unknown },
  ) => Promise<RedoclyConfig>
  readonly lintFromString: (options: {
    source: string
    absoluteRef?: string
    config: RedoclyConfig
    externalRefResolver: unknown
  }) => Promise<unknown[]>
  readonly getLineColLocation: (location: unknown) => unknown
}

const member = (module: unknown, name: string): never => {
  const value: unknown = getProp(module, name) ?? getProp(getProp(module, "default"), name)
  if (value === undefined) throw new AspecLintError("internal", `the Redocly package has no export ${name}`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shapes from the package's type declarations
  return value as never
}

/** Imports Redocly's package (rejects with `vendor-missing` when it is not installed). */
export const importRedocly = async (origin: string, io: ToolIO) => {
  const { modules, versions } = await loadPackages("redocly", origin, REDOCLY_PACKAGES, io)
  const [core] = modules
  const redocly: RedoclyModules = {
    BaseResolver: member(core, "BaseResolver"),
    loadConfig: member(core, "loadConfig"),
    createConfig: member(core, "createConfig"),
    lintFromString: member(core, "lintFromString"),
    getLineColLocation: member(core, "getLineColLocation"),
  }
  return { redocly, versions }
}

const refuseRemote = (url: unknown): Promise<never> =>
  Promise.reject(new Error(`remote documents are not read: ${String(url)}`))

/** A resolver that reads local files only (one per document: it caches what it read). */
export const localResolver = (redocly: RedoclyModules): unknown =>
  new redocly.BaseResolver({ http: { headers: [], customFetch: refuseRemote } })

const PREFIX = "redocly:"

/** The rule ids Redocly knows for any specification (the `all` preset), to tell which settings are its own. */
const knownRules = async (redocly: RedoclyModules): Promise<Set<string>> => {
  const all = await redocly.createConfig({ extends: ["all"] }, { externalRefResolver: localResolver(redocly) })
  const rules = getProp(all, "rules")
  const names = new Set<string>()
  if (isPlainObject(rules))
    for (const byVersion of Object.values(rules))
      if (isPlainObject(byVersion)) for (const name of Object.keys(byVersion)) names.add(name)
  return names
}

/** The loaded configuration, the files it was read from and the settings that name Redocly rules. */
export interface LoadedRedocly {
  readonly config: RedoclyConfig
  /** The directory `apis` roots are relative to. */
  readonly directory: string
  readonly files: readonly string[]
  readonly claimed: ReadonlySet<string>
}

/** Loads the configuration a tool configuration describes. */
export const loadRedoclyConfig = async (redocly: RedoclyModules, config: ToolConfig): Promise<LoadedRedocly> => {
  const externalRefResolver = localResolver(redocly)
  if (config.file !== undefined) {
    const file = resolve(config.file)
    const loaded = await redocly.loadConfig({ configPath: file, externalRefResolver })
    return { config: loaded, directory: dirname(file), files: [file], claimed: new Set() }
  }
  const presets = (config.extends ?? []).flatMap((entry) =>
    entry.kind === "preset" && entry.mode !== "off" ? [entry.name.slice(PREFIX.length)] : [],
  )
  const known = config.rules === undefined || config.rules.length === 0 ? new Set<string>() : await knownRules(redocly)
  const own = (config.rules ?? []).filter((setting) => known.has(setting.name))
  const rules = Object.fromEntries(
    own.map((setting) => [
      setting.name,
      isPlainObject(setting.options) ? { ...setting.options, severity: setting.severity } : setting.severity,
    ]),
  )
  const loaded = await redocly.createConfig(
    { extends: presets, rules },
    { configPath: config.origin, externalRefResolver },
  )
  return {
    config: loaded,
    directory: dirname(config.origin),
    files: [],
    claimed: new Set(own.map((setting) => setting.name)),
  }
}

/** The configuration of a document: the `apis` entry whose root is the document, else the configuration itself. */
export const configFor = (loaded: LoadedRedocly, path: string | null): RedoclyConfig => {
  const apis = getProp(loaded.config.resolvedConfig, "apis")
  if (path === null || !isPlainObject(apis)) return loaded.config
  for (const [alias, api] of Object.entries(apis)) {
    const root = getProp(api, "root")
    if (isString(root) && resolve(loaded.directory, root) === path) return loaded.config.forAlias(alias)
  }
  return loaded.config
}
