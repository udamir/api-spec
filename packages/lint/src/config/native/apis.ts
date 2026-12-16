// API scoping (design 04 §4.4): `apis` names the APIs of a repository (`entry`: one document; `glob`: one API per
// matching document) with their own rule settings, and `overrides` change rule settings for APIs by name pattern or
// for documents by glob. A document's settings are those of the APIs it belongs to, in `apis` order, then those of the
// matching overrides, in order; later settings win. The patterns match the document's path relative to the
// configuration's directory.

import { dirname, posix, relative, sep } from "node:path"
import { getArray, getString, isPlainObject, type JsonObject } from "../../core/index.ts"
import { ruleOperations, type Operation } from "./collect.ts"
import type { ConfigFile } from "./files.ts"

/** True when the path matches the glob pattern; a pattern without `/` matches the file name. */
const globMatch = (source: string, pattern: string): boolean =>
  posix.matchesGlob(pattern.includes("/") ? source : posix.basename(source), pattern)

/** `source` relative to the configuration's directory, with `/` separators. */
const relativeTo = (configuration: string, source: string): string =>
  relative(dirname(configuration), source).split(sep).join("/")

/** One API of `apis`. */
export interface ApiScope {
  readonly name: string
  /** True when the document (its path relative to the configuration) belongs to the API. */
  readonly matches: (relativeSource: string) => boolean
  readonly settings: readonly Operation[]
}

/** One entry of `overrides`. */
export interface OverrideScope {
  readonly apis: readonly string[] | undefined
  readonly files: readonly string[] | undefined
  readonly settings: readonly Operation[]
}

export interface Scopes {
  readonly apis: readonly ApiScope[]
  readonly overrides: readonly OverrideScope[]
}

const strings = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value) ? value.map(String) : undefined

const matcher = (entry: JsonObject): ((relativeSource: string) => boolean) => {
  const file = getString(entry, "entry")
  if (file !== undefined) {
    const normalized = posix.normalize(file)
    return (relativeSource) => relativeSource === normalized
  }
  const glob = String(entry["glob"])
  return (relativeSource) => posix.matchesGlob(relativeSource, glob)
}

/** The `apis` and `overrides` of a configuration (validated by the schema). */
export const scopesOf = (config: ConfigFile): Scopes => {
  const { data, context } = config
  const apis = (getArray(data, "apis") ?? []).filter(isPlainObject).map((entry, index): ApiScope => ({
    name: String(entry["name"]),
    matches: matcher(entry),
    settings: ruleOperations(entry["rules"], context, ["apis", index, "rules"]),
  }))
  const overrides = (getArray(data, "overrides") ?? []).filter(isPlainObject).map((entry, index): OverrideScope => ({
    apis: strings(entry["apis"]),
    files: strings(entry["files"]),
    settings: ruleOperations(entry["rules"], context, ["overrides", index, "rules"]),
  }))
  return { apis, overrides }
}

/** Every setting of the scopes (to check at load time that they name existing rules). */
export const allSettings = (scopes: Scopes): Operation[] => [
  ...scopes.apis.flatMap((api) => api.settings),
  ...scopes.overrides.flatMap((override) => override.settings),
]

const overrideMatches = (override: OverrideScope, names: readonly string[], relativeSource: string): boolean =>
  (override.apis?.some((pattern) => names.some((name) => posix.matchesGlob(name, pattern))) ?? false) ||
  (override.files?.some((pattern) => globMatch(relativeSource, pattern)) ?? false)

/** The settings for a document and a key naming the scopes they come from (the same key gives the same settings). */
export const settingsFor = (
  scopes: Scopes,
  configFile: string,
  source: string,
): { readonly key: string; readonly settings: readonly Operation[] } => {
  const relativeSource = relativeTo(configFile, source)
  const apis = scopes.apis.filter((api) => api.matches(relativeSource))
  const names = apis.map((api) => api.name)
  const overrides = scopes.overrides.filter((override) => overrideMatches(override, names, relativeSource))
  const key = [
    ...apis.map((api) => scopes.apis.indexOf(api)),
    "|",
    ...overrides.map((override) => scopes.overrides.indexOf(override)),
  ].join(",")
  return {
    key,
    settings: [...apis.flatMap((api) => api.settings), ...overrides.flatMap((override) => override.settings)],
  }
}
