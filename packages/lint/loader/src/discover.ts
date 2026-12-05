// Configuration discovery: a native configuration (`fast-lint.{yaml,yml,json}`, the dot optional) first; else the
// vendor files: the Spectral ruleset as Spectral's CLI finds it (`getDefaultRulesetFile`: the first file of the working
// directory whose name matches `.spectral.{yaml,yml,json,js,mjs}`, the dot optional, extended to `.cjs` and
// TypeScript) and Redocly's `redocly.yaml`. Names are compared in code-point order (Spectral takes the directory
// listing's order, which depends on the file system).

import { readdir } from "node:fs/promises"
import { basename, join } from "node:path"
import { codePointCompare } from "@fast-lint/core"

const DEFAULT_RULESET_FILE = /^\.?spectral\.(?:ya?ml|json|[cm]?js|[cm]?ts)$/
const NATIVE_CONFIG_FILE = /^\.?fast-lint\.(?:ya?ml|json)$/
/** Redocly CLI reads `redocly.yaml` next to the run (`config/constants.ts` `CONFIG_FILE_NAME`). */
const REDOCLY_CONFIG_FILE = "redocly.yaml"

/** True for a file name Spectral (and fast-lint) take as the default ruleset. */
export const isDefaultRulesetFile = (name: string): boolean =>
  DEFAULT_RULESET_FILE.test(name) || NATIVE_CONFIG_FILE.test(name)

/** True for a native configuration file (`fast-lint.yaml`, `.fast-lint.json`, …): the declarative rules front end. */
export const isNativeConfigFile = (file: string): boolean => NATIVE_CONFIG_FILE.test(basename(file))

/** True for a Redocly configuration file (`redocly.yaml`). */
export const isRedoclyConfigFile = (file: string): boolean => basename(file) === REDOCLY_CONFIG_FILE

/** The configuration files of a directory (design 14 §14.5): `fast-lint.yaml`, else the vendor files found. */
export interface ConfigFiles {
  /** The native configuration; when present, vendor files apply only through its `import:` list. */
  readonly native: string | undefined
  /** The Spectral ruleset (Spectral's choice of file) and `redocly.yaml`, when there is no native configuration. */
  readonly vendors: readonly string[]
}

/** The vendor files among sorted names: the Spectral ruleset (Spectral's choice), then `redocly.yaml`. */
const vendorNames = (names: readonly string[]): string[] =>
  [names.find((name) => DEFAULT_RULESET_FILE.test(name)), names.find(isRedoclyConfigFile)].filter(
    (name) => name !== undefined,
  )

/** The configuration files of `directory`. */
export const findConfigFiles = async (directory: string): Promise<ConfigFiles> => {
  const names = (await readdir(directory)).sort(codePointCompare)
  const native = names.find((name) => NATIVE_CONFIG_FILE.test(name))
  if (native !== undefined) return { native: join(directory, native), vendors: [] }
  return { native: undefined, vendors: vendorNames(names).map((name) => join(directory, name)) }
}

/** The vendor files of `directory` (`.spectral.*`, `redocly.yaml`), whether or not it has a native configuration. */
export const findVendorFiles = async (directory: string): Promise<string[]> =>
  vendorNames((await readdir(directory)).sort(codePointCompare)).map((name) => join(directory, name))

/** The default ruleset file of `directory` (a native configuration before a Spectral ruleset), or undefined. */
export const findRuleset = async (directory: string): Promise<string | undefined> => {
  const names = (await readdir(directory)).filter(isDefaultRulesetFile).sort(codePointCompare)
  const first = names.find((name) => NATIVE_CONFIG_FILE.test(name)) ?? names[0]
  return first === undefined ? undefined : join(directory, first)
}
