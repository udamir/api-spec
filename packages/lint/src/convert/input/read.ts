// Reading a configuration file: which format it is (by its name, else by its members), and its data: YAML and JSON
// through `@api-spec/yaml`, a JavaScript lint configuration through `import()` of the file (its exported data), a
// JavaScript ruleset through the ruleset loader of the tool runners.

import { basename, extname } from "node:path"
import { pathToFileURL } from "node:url"
import { parse } from "@api-spec/yaml"
import { AspecLintError, errorMessage, getProp, isPlainObject } from "../../core/index.ts"
import {
  ASSERTION_PRESETS,
  CONFIGURABLE_PREFIX,
  MODULE_LINT,
  SHAPES,
  TOOL_OF_SHAPE,
  toolOfName,
  type Shape,
  type Tool,
} from "../mapping/tools.ts"
import type { ConvertContext } from "../settings/context.ts"

/** A read configuration file. */
export interface Source {
  /** The absolute path. */
  readonly path: string
  readonly tool: Tool
  readonly data: unknown
}

const DATA = /^\.(?:ya?ml|json)$/i

/** Parses YAML or JSON text. */
export const parseData = (text: string, file: string): unknown => {
  try {
    return parse(text)
  } catch (error) {
    throw new AspecLintError("ruleset-invalid", `${file} cannot be read: ${errorMessage(error)}`)
  }
}

/** Reads and parses a YAML or JSON file. */
export const readData = async (context: ConvertContext, file: string): Promise<unknown> => {
  let text: string
  try {
    text = await context.io.readFile(file)
  } catch (error) {
    throw new AspecLintError("ruleset-not-found", `${file} cannot be read: ${errorMessage(error)}`)
  }
  return parseData(text, file)
}

/** The names a configuration extends (an entry is a name, or a name with its mode). */
const extendsNames = (data: unknown): string[] =>
  [getProp(data, "extends")]
    .flat()
    .map((entry: unknown) => (Array.isArray(entry) ? (entry[0] as unknown) : entry))
    .filter((name): name is string => typeof name === "string")

/** The shape of a data file without a known name, from its members. */
export const shapeOfData = (data: unknown): Shape => {
  const lint = getProp(data, MODULE_LINT)
  if (isPlainObject(lint) && getProp(data, "rules") === undefined) return "module"
  const rules = getProp(data, "rules")
  const configurable = isPlainObject(rules) && Object.keys(rules).some((name) => name.startsWith(CONFIGURABLE_PREFIX))
  const presets = extendsNames(data).some((name) => ASSERTION_PRESETS.some((preset) => preset === name))
  return configurable || presets || getProp(data, "apis") !== undefined ? "assertions" : "rulesets"
}

/** The exports of a JavaScript module: its default export, else the module namespace. */
const moduleData = (module: unknown): unknown => getProp(module, "default") ?? module

/** A JavaScript or TypeScript ruleset's definition as data, from the ruleset loader of the tool runners. */
const rulesetDefinition = async (path: string): Promise<unknown> =>
  (await import("../../vendors/index.ts")).rulesetDefinition(path)

/**
 * Reads a configuration file (an absolute path) as the configuration of `tool` when given, else of the tool its name
 * (or its members) tells. A JavaScript or TypeScript file is a lint configuration of the plugin shape or a ruleset.
 */
export const readSource = async (context: ConvertContext, path: string, tool?: Tool): Promise<Source> => {
  const named = tool ?? toolOfName(basename(path))
  if (DATA.test(extname(path)) || (named !== undefined && extname(path) === "")) {
    const data = await readData(context, path)
    return { path, tool: named ?? TOOL_OF_SHAPE[shapeOfData(data)], data }
  }
  if (named !== undefined && SHAPES[named] === "plugin")
    return { path, tool: named, data: moduleData(await import(pathToFileURL(path).href)) }
  if (named !== undefined && SHAPES[named] !== "rulesets")
    throw new AspecLintError("unsupported-input", `${path}: a ${named} configuration is a YAML or JSON file`)
  return { path, tool: TOOL_OF_SHAPE.rulesets, data: await rulesetDefinition(path) }
}
