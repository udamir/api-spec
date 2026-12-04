// Ruleset discovery: a native configuration (`fast-lint.{yaml,yml,json}`, the dot optional) first, else as Spectral's
// CLI does it (`getDefaultRulesetFile`): the first file of the working directory whose name matches
// `.spectral.{yaml,yml,json,js,mjs}` (the dot is optional), extended to `.cjs` and TypeScript. Names are compared in
// code-point order (Spectral takes the directory listing's order, which depends on the file system).

import { readdir } from "node:fs/promises"
import { basename, join } from "node:path"
import { codePointCompare } from "@fast-lint/core"

const DEFAULT_RULESET_FILE = /^\.?spectral\.(?:ya?ml|json|[cm]?js|[cm]?ts)$/
const NATIVE_CONFIG_FILE = /^\.?fast-lint\.(?:ya?ml|json)$/

/** True for a file name Spectral (and fast-lint) take as the default ruleset. */
export const isDefaultRulesetFile = (name: string): boolean =>
  DEFAULT_RULESET_FILE.test(name) || NATIVE_CONFIG_FILE.test(name)

/** True for a native configuration file (`fast-lint.yaml`, `.fast-lint.json`, …): the declarative rules front end. */
export const isNativeConfigFile = (file: string): boolean => NATIVE_CONFIG_FILE.test(basename(file))

/** The default ruleset file of `directory` (a native configuration before a Spectral ruleset), or undefined. */
export const findRuleset = async (directory: string): Promise<string | undefined> => {
  const names = (await readdir(directory)).filter(isDefaultRulesetFile).sort(codePointCompare)
  const first = names.find((name) => NATIVE_CONFIG_FILE.test(name)) ?? names[0]
  return first === undefined ? undefined : join(directory, first)
}
