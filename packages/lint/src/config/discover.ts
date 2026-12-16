// Configuration discovery: a native configuration first: `aspec-lint.{yaml,yml,json}` (the dot optional), else the
// `lint:` section of the directory's `aspec.yaml`; `aspec-lint.*` together with a `lint:` section is a configuration
// error. Else the configuration files of external tools, each run by its tool: those of the tools that lint on
// discovery, from the one discovery list of the tool runners (which the converter reads too). Names are compared in
// code-point order, so the choice does not depend on the file system's listing order.

import { readdir, readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { codePointCompare, AspecLintError } from "../core/index.ts"

const NATIVE_CONFIG_FILE = /^\.?aspec-lint\.(?:ya?ml|json)$/
/** aspec's manifest, whose `lint:` section is a native configuration. */
export const ASPEC_MANIFEST = "aspec.yaml"
/** A top-level `lint:` member of a YAML mapping. */
const LINT_SECTION = /^lint[ \t]*:/m

/** True for a native configuration file (`aspec-lint.yaml`, `.aspec-lint.json`, `aspec.yaml`, …): the declarative rules front end. */
export const isNativeConfigFile = (file: string): boolean => {
  const name = basename(file)
  return NATIVE_CONFIG_FILE.test(name) || name === ASPEC_MANIFEST
}

/** True when the `aspec.yaml` of `directory` (listed in `names`) has a `lint:` section. */
const hasLintSection = async (directory: string, names: readonly string[]): Promise<boolean> =>
  names.includes(ASPEC_MANIFEST) && LINT_SECTION.test(await readFile(join(directory, ASPEC_MANIFEST), "utf8"))

/**
 * The native configuration among the sorted names of `directory`: `aspec-lint.*`, else `aspec.yaml` with a `lint:`
 * section. Both a standalone file and a `lint:` section reject with `ruleset-invalid`.
 */
const nativeName = async (directory: string, names: readonly string[]): Promise<string | undefined> => {
  const standalone = names.find((name) => NATIVE_CONFIG_FILE.test(name))
  const section = (await hasLintSection(directory, names)) ? ASPEC_MANIFEST : undefined
  if (standalone !== undefined && section !== undefined)
    throw new AspecLintError(
      "ruleset-invalid",
      `${join(directory, standalone)} and the lint: section of ${join(directory, ASPEC_MANIFEST)} both configure the linter: keep one`,
    )
  return standalone ?? section
}

/** The configuration files of a directory: the native configuration, else the tool configuration files found. */
export interface ConfigFiles {
  /** The native configuration; when present, tool configuration files apply only through its `import:` list. */
  readonly native: string | undefined
  /** The configuration files of external tools, when there is no native configuration. */
  readonly vendors: readonly string[]
}

/** The tool configuration files among the names of a directory that the linter runs, in discovery order. */
const vendorNames = async (names: readonly string[]): Promise<string[]> =>
  (await import("../vendors/index.ts")).toolFilesOf(names, "run")

/** The configuration files of `directory`. */
export const findConfigFiles = async (directory: string): Promise<ConfigFiles> => {
  const names = (await readdir(directory)).sort(codePointCompare)
  const native = await nativeName(directory, names)
  if (native !== undefined) return { native: join(directory, native), vendors: [] }
  return { native: undefined, vendors: (await vendorNames(names)).map((name) => join(directory, name)) }
}

/** The tool configuration files of `directory`, whether or not it has a native configuration. */
export const findVendorFiles = async (directory: string): Promise<string[]> =>
  (await vendorNames(await readdir(directory))).map((name) => join(directory, name))
