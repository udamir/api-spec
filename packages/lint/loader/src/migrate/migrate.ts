// spectral-ruleset-migrator for YAML and JSON rulesets (index.ts and its transformers): `except` becomes overrides,
// `functions` are imported from `functionsDir`, `extends` are resolved (built-in names, files, npm packages) and
// loaded recursively, format names become formats. The result is a JavaScript definition for `compileRuleset`.

import { AspecLintError, isObject } from "@api-spec/lint-core"
import { CompiledInput } from "../definition/ruleset.ts"
import { formatsNamed } from "./formats.ts"
import { renameRules, migrateRules, type FunctionScope } from "./rules.ts"
import { items, members } from "../values.ts"
import type { Locator } from "./locate.ts"

type Definition = Record<string, unknown>

/** What migrating one file needs: reading files and modules, resolving `extends`. */
export interface MigrationContext {
  readonly locator: Locator
  /** Reads, parses and checks a YAML or JSON ruleset; the same object for a file already being migrated. */
  readonly readRuleset: (file: string) => Promise<Definition>
  readonly importModule: (file: string) => Promise<unknown>
}

/** spectral-ruleset-migrator transformers/except.ts: `except` entries as overrides turning rules off. */
const exceptOverrides = (except: Readonly<Record<string, unknown>>): Definition[] =>
  Object.entries(except).map(([pattern, names]) => ({
    files: [pattern.startsWith("#") ? `**${pattern}` : pattern],
    // validated: an array of rule names
    rules: Object.fromEntries(items(names).map((name) => [String(name), "off"])),
  }))

const isMissingModule = (error: unknown): boolean => {
  const code: unknown = error instanceof Error ? Reflect.get(error, "code") : undefined
  return code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND"
}

/** A function module; a missing file is reported with the path the ruleset implies, as Spectral's bundler does. */
const importFunction = async (
  module: { readonly file: string; readonly specifier: string },
  context: MigrationContext,
): Promise<unknown> => {
  try {
    return await context.importModule(module.file)
  } catch (error) {
    if (!isMissingModule(error)) throw error
    throw new AspecLintError("ruleset-not-found", `Cannot find module '${module.specifier}'`, { cause: error })
  }
}

const functionScope = async (data: Definition, file: string, context: MigrationContext): Promise<FunctionScope> => {
  const scope = new Map<string, unknown>()
  const names = data["functions"]
  if (!Array.isArray(names)) return scope
  const directory = typeof data["functionsDir"] === "string" ? data["functionsDir"] : "functions"
  for (const name of names) {
    const module = context.locator.functionModule(file, directory, String(name))
    scope.set(module.name, await importFunction(module, context))
  }
  return scope
}

/** One `extends` entry: a built-in ruleset, a YAML/JSON ruleset migrated in turn, or a JavaScript module. */
const extension = async (name: unknown, file: string, context: MigrationContext): Promise<unknown> => {
  if (typeof name !== "string") throw new TypeError(`${String(name)} is not a string`)
  const target = await context.locator.extension(name, file)
  if (target instanceof CompiledInput) return target
  if (target.basic) return context.readRuleset(target.file)
  return context.importModule(target.file)
}

const migrateExtends = async (value: unknown, file: string, context: MigrationContext): Promise<unknown> => {
  if (typeof value === "string") return extension(value, file, context)
  if (!Array.isArray(value)) throw new TypeError(`${String(value)} is not an array`)
  const out: unknown[] = []
  for (const item of value)
    out.push(
      Array.isArray(item) ? [await extension(item[0], file, context), item[1]] : await extension(item, file, context),
    )
  return out
}

const migrateAliases = (aliases: unknown): unknown =>
  // validated: an object
  Object.fromEntries(
    Object.entries(members(aliases)).map(([name, alias]) => {
      if (!isObject(alias)) return [name, alias]
      const targets = alias["targets"]
      if (!Array.isArray(targets)) return [name, alias]
      const migrated = targets.map((target: unknown) =>
        isObject(target) && "formats" in target ? { ...target, formats: formatsNamed(target["formats"]) } : target,
      )
      return [name, { ...alias, targets: migrated }]
    }),
  )

interface Part {
  readonly file: string
  readonly scope: FunctionScope
  readonly context: MigrationContext
}

/** The members `extends`, `formats` and `rules` of a ruleset or an override. */
const migrateMember = async (key: string, value: unknown, part: Part): Promise<unknown> => {
  if (key === "extends") return migrateExtends(value, part.file, part.context)
  if (key === "formats") return formatsNamed(value)
  if (key === "rules") return migrateRules(value, part.scope)
  return value
}

const migrateObject = async (data: Definition, part: Part, top: boolean): Promise<Definition> => {
  const out: Definition = {}
  for (const [key, value] of Object.entries(data)) {
    if (top && (key === "functions" || key === "functionsDir")) continue
    if (top && key === "aliases") out[key] = migrateAliases(value)
    else if (top && key === "overrides" && Array.isArray(value))
      out[key] = await Promise.all(
        value.map((override: unknown) => (isObject(override) ? migrateObject(override, part, false) : override)),
      )
    else out[key] = await migrateMember(key, value, part)
  }
  return out
}

/** The JavaScript definition of a migrated YAML or JSON ruleset. */
export const migrate = async (data: Definition, file: string, context: MigrationContext): Promise<Definition> => {
  const prepared: Definition = { ...data }
  if (isObject(prepared["except"])) {
    const overrides: unknown[] = Array.isArray(prepared["overrides"]) ? [...(prepared["overrides"] as unknown[])] : []
    prepared["overrides"] = [...overrides, ...exceptOverrides(prepared["except"])]
    delete prepared["except"]
  }
  if (isObject(prepared["rules"])) prepared["rules"] = renameRules(prepared["rules"])
  const scope = await functionScope(prepared, file, context)
  return migrateObject(prepared, { file, scope, context }, true)
}
