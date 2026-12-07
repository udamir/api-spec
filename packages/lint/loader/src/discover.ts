// Configuration discovery: a native configuration first: `aspec-lint.{yaml,yml,json}` (the dot optional), else the
// `lint:` section of the directory's `aspec.yaml`, else the legacy `fast-lint.{yaml,yml,json}` (the linter's name before
// it moved into aspec); `aspec-lint.*` together with a `lint:` section is a configuration error. Else the
// vendor files: the Spectral ruleset as Spectral's CLI finds it (`getDefaultRulesetFile`: the first file of the working
// directory whose name matches `.spectral.{yaml,yml,json,js,mjs}`, the dot optional, extended to `.cjs` and
// TypeScript) and Redocly's `redocly.yaml`. Names are compared in code-point order (Spectral takes the directory
// listing's order, which depends on the file system).

import { readdir, readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { codePointCompare, AspecLintError } from "@api-spec/lint-core"

const DEFAULT_RULESET_FILE = /^\.?spectral\.(?:ya?ml|json|[cm]?js|[cm]?ts)$/
const NATIVE_CONFIG_FILE = /^\.?aspec-lint\.(?:ya?ml|json)$/
/** The native configuration's name before the linter moved into aspec, discovered after the others. */
const LEGACY_CONFIG_FILE = /^\.?fast-lint\.(?:ya?ml|json)$/
/** aspec's manifest, whose `lint:` section is a native configuration. */
export const ASPEC_MANIFEST = "aspec.yaml"
/** A top-level `lint:` member of a YAML mapping. */
const LINT_SECTION = /^lint[ \t]*:/m
/** Redocly CLI reads `redocly.yaml` next to the run (`config/constants.ts` `CONFIG_FILE_NAME`). */
const REDOCLY_CONFIG_FILE = "redocly.yaml"

const isStandalone = (name: string): boolean => NATIVE_CONFIG_FILE.test(name) || LEGACY_CONFIG_FILE.test(name)

/** True for a file name Spectral (and aspec lint) take as the default ruleset. */
export const isDefaultRulesetFile = (name: string): boolean => DEFAULT_RULESET_FILE.test(name) || isStandalone(name)

/**
 * True for a native configuration file (`aspec-lint.yaml`, `.aspec-lint.json`, `aspec.yaml`, the legacy `fast-lint.yaml`,
 * …): the declarative rules front end.
 */
export const isNativeConfigFile = (file: string): boolean => {
  const name = basename(file)
  return isStandalone(name) || name === ASPEC_MANIFEST
}

/** True when the `aspec.yaml` of `directory` (listed in `names`) has a `lint:` section. */
const hasLintSection = async (directory: string, names: readonly string[]): Promise<boolean> =>
  names.includes(ASPEC_MANIFEST) && LINT_SECTION.test(await readFile(join(directory, ASPEC_MANIFEST), "utf8"))

/**
 * The native configuration among the sorted names of `directory`: `aspec-lint.*`, else `aspec.yaml` with a `lint:`
 * section, else the legacy `fast-lint.*`. Both a standalone file and a `lint:` section reject with `ruleset-invalid`.
 */
const nativeName = async (directory: string, names: readonly string[]): Promise<string | undefined> => {
  const standalone = names.find((name) => NATIVE_CONFIG_FILE.test(name))
  const section = (await hasLintSection(directory, names)) ? ASPEC_MANIFEST : undefined
  if (standalone !== undefined && section !== undefined)
    throw new AspecLintError(
      "ruleset-invalid",
      `${join(directory, standalone)} and the lint: section of ${join(directory, ASPEC_MANIFEST)} both configure the linter: keep one`,
    )
  return standalone ?? section ?? names.find((name) => LEGACY_CONFIG_FILE.test(name))
}

/** True for a Redocly configuration file (`redocly.yaml`). */
export const isRedoclyConfigFile = (file: string): boolean => basename(file) === REDOCLY_CONFIG_FILE

/** The configuration files of a directory (design 14 §14.5): `aspec-lint.yaml`, else the vendor files found. */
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
  const native = await nativeName(directory, names)
  if (native !== undefined) return { native: join(directory, native), vendors: [] }
  return { native: undefined, vendors: vendorNames(names).map((name) => join(directory, name)) }
}

/** The vendor files of `directory` (`.spectral.*`, `redocly.yaml`), whether or not it has a native configuration. */
export const findVendorFiles = async (directory: string): Promise<string[]> =>
  vendorNames((await readdir(directory)).sort(codePointCompare)).map((name) => join(directory, name))

/** The default ruleset file of `directory` (a native configuration before a Spectral ruleset), or undefined. */
export const findRuleset = async (directory: string): Promise<string | undefined> => {
  const names = (await readdir(directory)).sort(codePointCompare)
  const first = (await nativeName(directory, names)) ?? names.find(isDefaultRulesetFile)
  return first === undefined ? undefined : join(directory, first)
}
