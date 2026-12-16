// What a cached result depends on besides the documents (review R-05): the tool (package version; a run from source
// has its own identity per process), the runtime (Node, V8, ICU and Unicode versions: regular expressions, casing,
// collation), the options that change results, and the ruleset (a built-in name, or the contents of every file and
// module it was built from).

import { createHash, randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { codePointCompare } from "../core/index.ts"
import type { LoadedRuleset } from "../config/index.ts"
import { isBuiltinName } from "./builtin.ts"
import { rulesetKey, rulesetModules } from "./cache.ts"
import type { Choice } from "./select.ts"
import type { LintOptions } from "./types.ts"
import { VERSION } from "./version.ts"

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex")

/**
 * The identity of the code: `dist` for a build (its version names it), and for modules run from source (`.ts`) a
 * value of this process only, since the sources change without a version change: entries never outlive the process.
 */
export const codeIdentity = (url: string): string => (url.endsWith(".ts") ? `source ${randomUUID()}` : "dist")

const CODE = codeIdentity(import.meta.url)

/** Tool and runtime: a cache entry written under another one is ignored. */
export const environmentKey = (): string => {
  const { node, v8, icu, unicode } = process.versions
  return sha256(JSON.stringify([VERSION, CODE, node, v8, icu, unicode]))
}

const OPTION_DEFAULTS = {
  encoding: "utf8",
  ignoreUnknownFormat: false,
  root: null,
  allowRemote: [],
  references: "follow",
  discover: true,
  defaults: true,
} as const

/** The options that change which files are read and what the results are. */
export const optionsKey = (options: LintOptions): string => {
  const all = { ...OPTION_DEFAULTS, ...options }
  return JSON.stringify([
    resolve(options.cwd ?? process.cwd()),
    all.encoding,
    all.ignoreUnknownFormat,
    all.root,
    all.allowRemote,
    all.references,
    all.discover,
    all.defaults,
  ])
}

const CODE_FILE = /\.[cm]?[jt]sx?$/

const isRemote = (file: string): boolean => /^https?:/i.test(file)

const contents = async (file: string): Promise<string> => {
  try {
    return await readFile(file, "utf8")
  } catch {
    return "\0missing"
  }
}

/** A loaded ruleset's files, and for a ruleset with code the modules its loading loaded; undefined when remote. */
const loadedFingerprint = async (loaded: LoadedRuleset): Promise<string | undefined> => {
  if (loaded.files.some(isRemote)) return undefined
  const hash = createHash("sha256").update(await rulesetKey(loaded.files))
  if (loaded.files.some((file) => CODE_FILE.test(file))) {
    const own = new Set(loaded.files)
    const modules = rulesetModules(loaded).filter((file) => !own.has(file))
    for (const file of modules.sort(codePointCompare)) hash.update(`\0${file}\0${await contents(file)}`)
  }
  return `files ${hash.digest("hex")}`
}

/**
 * The ruleset part of a cache key; undefined when results must not be cached: a compiled ruleset object (its code is
 * unknown), custom loader IO, or a ruleset read from the network. `tools`: the key of the external tools the
 * configuration runs (their versions and configuration files).
 */
export const rulesetFingerprint = async (
  options: LintOptions,
  choice: Choice | undefined,
  tools?: string,
): Promise<string | undefined> => {
  const base = choice?.kind === "tools" ? "tools" : await baseFingerprint(options, choice)
  return base === undefined || tools === undefined ? base : `${base} tools ${tools}`
}

/** The fingerprint of the native part: a built-in name, the defaults, or the files of a loaded configuration. */
const baseFingerprint = (
  options: LintOptions,
  choice: Extract<Choice, { kind: "loaded" }> | undefined,
): Promise<string | undefined> => {
  const input = options.ruleset
  if (typeof input === "object") return Promise.resolve(undefined)
  if (input !== undefined && isBuiltinName(input)) return Promise.resolve(`builtin ${input}`)
  if (choice === undefined) return Promise.resolve(options.defaults === false ? undefined : "defaults")
  if (options.loader?.io !== undefined) return Promise.resolve(undefined)
  return loadedFingerprint(choice.loaded)
}
