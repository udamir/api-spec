// The definition of a JavaScript or TypeScript Spectral ruleset as data, for the converter: the ruleset is loaded by
// the bundler as the runner loads it, and its values that are code become names: a preset ruleset object its alias, a
// core function its name, a format its name, any other function an opaque `custom:<name>` (its body is never read).
// Core functions and formats are known by identity with the exports of the packages Spectral's own packages use.

import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { AspecLintError, errorMessage, getProp, isPlainObject } from "../../core/index.ts"
import type { ToolIO } from "../contract.ts"
import { bundlerIO, importSpectral, PRESETS, type Reads } from "./load.ts"

/** The packages whose exports name the core functions and the formats, and the Spectral package that depends on each. */
const NAMED_EXPORTS: readonly { readonly name: string; readonly from: string }[] = [
  { name: "@stoplight/spectral-functions", from: "@stoplight/spectral-rulesets" },
  { name: "@stoplight/spectral-formats", from: "@stoplight/spectral-core" },
]

/** The marker of a value that is code the converter does not read. */
const CUSTOM = "custom:"

/** The exports of a package as it is installed for the Spectral package `from`; empty when it cannot be loaded. */
const exportsOf = async (name: string, from: string, io: ToolIO): Promise<Readonly<Record<string, unknown>>> => {
  const directory = await io.packageDirectory(from)
  if (directory === undefined) return {}
  try {
    const entry = createRequire(join(directory, "package.json")).resolve(name)
    const module: unknown = await io.importPackage(pathToFileURL(entry).href)
    return Object.assign({}, getProp(module, "default"), module)
  } catch {
    return {}
  }
}

/** Code values by identity → their names: the presets' aliases, the core functions' and the formats' export names. */
const knownValues = async (presets: Readonly<Record<string, unknown>>, io: ToolIO): Promise<Map<unknown, string>> => {
  const names = new Map<unknown, string>()
  for (const [alias, preset] of Object.entries(PRESETS)) names.set(presets[preset], alias)
  for (const { name, from } of NAMED_EXPORTS)
    for (const [key, value] of Object.entries(await exportsOf(name, from, io)))
      if (typeof value === "function" && !names.has(value)) names.set(value, key)
  return names
}

/** A function's opaque name. */
const customName = (value: { readonly name: string }): string =>
  `${CUSTOM}${value.name === "" ? "anonymous" : value.name}`

/** The definition as data: known code values by name, other functions opaque, other non-data values as text. */
const asData = (value: unknown, known: ReadonlyMap<unknown, string>, seen: Set<unknown>): unknown => {
  const name = known.get(value)
  if (name !== undefined) return name
  if (typeof value === "function") return customName(value)
  if (value === null || typeof value !== "object") return value
  if (seen.has(value)) return `${CUSTOM}cycle`
  seen.add(value)
  try {
    if (Array.isArray(value)) return value.map((item) => asData(item, known, seen))
    // oxlint-disable-next-line typescript/no-base-to-string -- a non-plain value (a RegExp, a Date) is written as its text
    if (!isPlainObject(value)) return String(value)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, asData(item, known, seen)]))
  } finally {
    seen.delete(value)
  }
}

/**
 * The definition of the JavaScript or TypeScript ruleset `file` as data; rejects with `vendor-missing` when Spectral's
 * packages are not installed and with `ruleset-invalid` when the ruleset does not load.
 */
export const rulesetDefinition = async (file: string, io: ToolIO): Promise<unknown> => {
  const { spectral } = await importSpectral(file, io)
  const reads: Reads = { files: new Set() }
  let definition: unknown
  try {
    definition = (await spectral.bundleAndLoadRuleset(resolve(file), bundlerIO(io, reads))).definition
  } catch (error) {
    throw new AspecLintError("ruleset-invalid", `${file} cannot be loaded: ${errorMessage(error)}`, { cause: error })
  }
  return asData(definition, await knownValues(spectral.presets, io), new Set())
}
