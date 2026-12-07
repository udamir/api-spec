// Redocly plugins (`plugins: [./plugin.js]`, Redocly CLI 2.87.0 `config/config-resolvers.ts` `resolvePlugins`): a
// module exporting a plugin object (deprecated format, with `id`), a creator function, or `default` creator, or a list
// of them. fast-lint takes what it can map: `configs` (presets of rule settings, `extends: [<id>/<name>]`) and
// `assertions` (custom assertion functions of configurable rules). Visitor rules, preprocessors and type extensions need
// Redocly's walker (design 13 §13.5): a configuration that turns one on is rejected; decorators run only in `bundle`.

import { dirname, isAbsolute, resolve } from "node:path"
import { errorMessage, isObject, isPlainObject } from "../../core/index.ts"
import type { LoaderIO } from "../io.ts"
import { sectionsOf, type Governance } from "./governance.ts"

/** What fast-lint keeps of a plugin. */
export interface RedoclyPlugin {
  readonly id: string
  /** The module the plugin came from. */
  readonly file: string
  /** Custom assertion functions by name. */
  readonly assertions: Readonly<Record<string, unknown>>
  /** Presets by name. */
  readonly configs: Readonly<Record<string, Governance>>
  /** Names of the plugin's visitor rules, preprocessors and decorators (any spec version). */
  readonly rules: ReadonlySet<string>
  readonly preprocessors: ReadonlySet<string>
  readonly decorators: ReadonlySet<string>
  readonly typeExtension: boolean
}

/** Where a plugin module is: a path relative to the configuration, else an npm package. */
const locate = (specifier: string, file: string, io: LoaderIO): string => {
  if (isAbsolute(specifier) || specifier.startsWith(".")) return resolve(dirname(file), specifier)
  return io.resolvePackage(specifier, dirname(file)) ?? resolve(dirname(file), specifier)
}

/** Calls a plugin creator. */
const create = async (creator: Function, contentDir: string): Promise<unknown> => {
  const created: unknown = await Reflect.apply(creator, undefined, [{ contentDir }])
  return created
}

/** The plugin instances a module's export stands for (creators called with Redocly's `{ contentDir }`). */
const instancesOf = async (value: unknown, contentDir: string): Promise<unknown[]> => {
  if (Array.isArray(value)) return (await Promise.all(value.map((item) => instancesOf(item, contentDir)))).flat()
  if (typeof value === "function") return instancesOf(await create(value, contentDir), contentDir)
  if (isObject(value) && !("id" in value) && typeof value["default"] === "function")
    return instancesOf(await create(value["default"], contentDir), contentDir)
  return value === undefined || value === null ? [] : [value]
}

/** The names of a per-spec-version map (`{ oas3: { name: fn } }`). */
const namesOf = (value: unknown): Set<string> =>
  new Set(Object.values(isObject(value) ? value : {}).flatMap((map) => (isObject(map) ? Object.keys(map) : [])))

const configsOf = (value: unknown): Record<string, Governance> =>
  Object.fromEntries(
    Object.entries(isPlainObject(value) ? value : {}).flatMap(([name, config]): [string, Governance][] =>
      isPlainObject(config) ? [[name, sectionsOf(config)]] : [],
    ),
  )

const pluginOf = (instance: unknown, file: string): RedoclyPlugin | undefined => {
  if (!isObject(instance) || typeof instance["id"] !== "string") return undefined
  return {
    id: instance["id"],
    file,
    assertions: isObject(instance["assertions"]) ? { ...instance["assertions"] } : {},
    configs: configsOf(instance["configs"]),
    rules: namesOf(instance["rules"]),
    preprocessors: namesOf(instance["preprocessors"]),
    decorators: namesOf(instance["decorators"]),
    typeExtension: instance["typeExtension"] !== undefined,
  }
}

/** Loads the plugins a configuration file lists; throws `Plugin "<name>" not found.` as Redocly does. */
export const loadPlugins = async (list: unknown, file: string, io: LoaderIO): Promise<RedoclyPlugin[]> => {
  const specifiers = Array.isArray(list) ? list.filter((item) => typeof item === "string") : []
  const plugins: RedoclyPlugin[] = []
  for (const specifier of specifiers) {
    const path = locate(specifier, file, io)
    let exported: unknown
    try {
      exported = await io.importModule(path)
    } catch (error) {
      throw new Error(`Plugin "${specifier}" not found. ${errorMessage(error)}`, { cause: error })
    }
    for (const instance of await instancesOf(exported, dirname(file))) {
      const plugin = pluginOf(instance, path)
      if (plugin !== undefined) plugins.push(plugin)
    }
  }
  return plugins
}
