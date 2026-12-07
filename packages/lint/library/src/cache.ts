// Loaded rulesets kept for the life of the process, keyed by the contents of every file the ruleset was built from
// (the ruleset, the rulesets it extends, its function modules) and the package version: a host that lints again
// (an editor, a watch mode, repeated `lint` calls) reuses the compiled ruleset until one of those files changes.

import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { loadRuleset as load, type LoadedRuleset, type LoadOptions } from "@api-spec/lint-loader"
import type { CompatMode } from "@api-spec/lint-rulesets"
import { builtinsFor } from "./builtin.ts"
import { recordModules } from "./modules.ts"
import { VERSION } from "./version.ts"

interface Entry {
  readonly key: string
  readonly loaded: LoadedRuleset
}

const entries = new Map<string, Entry>()

/** The module files each loaded ruleset's loading loaded (`modules.ts`). */
const modules = new WeakMap<LoadedRuleset, readonly string[]>()

/** The module files loaded while `loaded` was loaded by `loadRuleset` (empty for a ruleset loaded elsewhere). */
export const rulesetModules = (loaded: LoadedRuleset): string[] => [...(modules.get(loaded) ?? [])]

const loadRecorded = async (path: string, options: LoadOptions): Promise<LoadedRuleset> => {
  const { value, modules: files } = await recordModules(() => load(path, options))
  modules.set(value, files)
  return value
}

const contents = async (file: string): Promise<string> => {
  try {
    return await readFile(file, "utf8")
  } catch {
    return "\0missing"
  }
}

/** The key of a ruleset: package version, the options that change the result, every file's path and contents. */
export const rulesetKey = async (files: readonly string[], options: LoadOptions): Promise<string> => {
  const hash = createHash("sha256").update(`aspec-lint ${VERSION}\0`)
  hash.update(
    JSON.stringify([options.allowRemote ?? false, options.ignoreRuleProperties ?? [], options.compat ?? "auto"]),
  )
  for (const file of files) hash.update(`\0${file}\0${await contents(file)}`)
  return hash.digest("hex")
}

/** Only rulesets built from local files with serializable options can be keyed. */
const cacheable = (options: LoadOptions): boolean => options.io === undefined && options.builtins === undefined

const isRemote = (file: string): boolean => /^https?:/i.test(file)

/** The loader's options under a compat mode: the built-in rulesets it extends are the mode's (unless given). */
export const withCompat = async (options: LoadOptions, compat: CompatMode): Promise<LoadOptions> => {
  if (compat === "auto") return options
  const withMode = { ...options, compat }
  return compat === "spectral" || options.builtins !== undefined
    ? withMode
    : { ...withMode, builtins: await builtinsFor(compat) }
}

/**
 * `@api-spec/lint-loader`'s `loadRuleset` with an in-process cache: a ruleset loaded before is returned again while every
 * file it was built from has the same contents. Remote rulesets and custom IO are not cached. Under `compat` (D-66) the
 * built-in rulesets the ruleset extends are the mode's.
 */
export const loadRuleset = async (
  file: string,
  options: LoadOptions = {},
  compat: CompatMode = "auto",
): Promise<LoadedRuleset> => {
  const path = isRemote(file) ? file : resolve(file)
  if (!cacheable(options)) return load(path, await withCompat(options, compat))
  const entry = `${compat}\u0000${path}`
  const hit = entries.get(entry)
  if (hit !== undefined && (await rulesetKey(hit.loaded.files, options)) === hit.key) return hit.loaded
  const loaded = await loadRecorded(path, await withCompat(options, compat))
  if (!loaded.files.some(isRemote)) entries.set(entry, { key: await rulesetKey(loaded.files, options), loaded })
  return loaded
}

/** Forgets every cached ruleset. */
export const clearRulesetCache = (): void => {
  entries.clear()
}
