// Reading `aspec-lint.yaml` (the `lint:` section of `aspec.yaml`, the legacy `aspec-lint.yaml`) and the rule files it extends: parse (YAML or JSON), validate against the format's schema,
// and resolve `extends` entries to built-in rulesets or rule files (a directory stands for its YAML and JSON files).

import { basename, dirname, extname, join, resolve } from "node:path"
import {
  codePointCompare,
  errorMessage,
  AspecLintError,
  isPlainObject,
  type JsonObject,
  type JsonPath,
  type Range,
} from "../../core/index.ts"
import { parseJson, parseYaml } from "../../parse/index.ts"
import { located, ConfigError, type SourceContext } from "../errors.ts"
import { ASPEC_MANIFEST } from "../discover.ts"
import type { LoaderIO } from "../io.ts"
import { schemaErrors, withPath } from "./validate.ts"

/** A configuration or rule file, parsed and valid. */
export interface ConfigFile {
  readonly file: string
  readonly data: JsonObject
  readonly context: SourceContext
}

const RULE_FILE = /\.(?:ya?ml|json)$/i

/** The parsed text of a configuration file, rejected on a syntax error or when it is not an object. */
const parseConfig = (text: string, file: string): { data: JsonObject; context: SourceContext; locate: Locate } => {
  const parsed = extname(file).toLowerCase() === ".json" ? parseJson(text, file) : parseYaml(text, file)
  const context: SourceContext = { source: file, locate: (path) => parsed.locate(path, false)?.range }
  const syntax = parsed.diagnostics.find((diagnostic) => diagnostic.severity === 0)
  if (syntax !== undefined)
    throw new AggregateError([located(new ConfigError("invalid-syntax", syntax.message, []), context)])
  if (!isPlainObject(parsed.data))
    throw new AggregateError([
      located(new ConfigError("invalid-configuration", withPath([], "must be an object"), []), context),
    ])
  return { data: parsed.data, context, locate: (path) => parsed.locate(path, false)?.range }
}

type Locate = (path: JsonPath) => Range | undefined

/**
 * The `lint:` section of an `aspec.yaml` as the configuration: inline, or a file it names (`lint: { config: ./x.yaml }`,
 * read instead); locations point into the section. Undefined for any other file.
 */
const aspecSection = (
  file: string,
  data: JsonObject,
  locate: Locate,
): { readonly data: JsonObject; readonly context: SourceContext } | { readonly config: string } | undefined => {
  if (basename(file) !== ASPEC_MANIFEST) return undefined
  const section = data["lint"]
  if (!isPlainObject(section))
    throw new AspecLintError("ruleset-invalid", `${file} has no lint: section (a mapping) to configure the linter`)
  const config = section["config"]
  if (typeof config === "string" && Object.keys(section).length === 1) return { config: resolve(dirname(file), config) }
  return { data: section, context: { source: file, locate: (path) => locate(["lint", ...path]) } }
}

/** Reads, parses and validates a file; `root` selects the configuration schema (else the rule file schema). */
export const readConfigFile = async (file: string, root: boolean, io: LoaderIO): Promise<ConfigFile> => {
  let text: string
  try {
    text = await io.readFile(file)
  } catch (error) {
    throw new AspecLintError("ruleset-not-found", errorMessage(error), { cause: error })
  }
  const parsed = parseConfig(text, file)
  const section = aspecSection(file, parsed.data, parsed.locate)
  if (section !== undefined && "config" in section) return readConfigFile(section.config, root, io)
  const { data, context } = section ?? parsed
  const errors = schemaErrors(data, root, context)
  if (errors.length > 0) throw new AggregateError(errors, `Invalid aspec lint configuration ${file}`)
  return { file, data, context }
}

export type ExtendsMode = "recommended" | "all" | "off"

/**
 * An `extends` entry: a built-in ruleset name with its mode, a tool's ruleset file (by path, with its mode), or rule
 * files (a file or the files of a directory).
 */
export type ExtendsEntry =
  | { readonly kind: "builtin"; readonly name: string; readonly mode: ExtendsMode }
  | { readonly kind: "ruleset"; readonly file: string; readonly mode: ExtendsMode }
  | { readonly kind: "files"; readonly files: readonly string[] }

const BUILTIN = /^[a-z][a-z0-9-]*:/
/** The names of tool ruleset files, and JavaScript or TypeScript modules (always a tool's ruleset). */
const TOOL_RULESET_NAME = /(?:^|[\\/])\.?spectral\.(?:ya?ml|json|[cm]?[jt]s)$|\.[cm]?[jt]s$/i
/** Members only a tool ruleset has. */
const TOOL_RULESET_MEMBERS = ["functions", "functionsDir", "aliases", "overrides", "parserOptions", "documentationUrl"]

/** True when a YAML or JSON file is a tool ruleset rather than a rule file: a tool ruleset's members or a rule with `given`. */
const isToolRulesetData = (data: unknown): boolean => {
  if (!isPlainObject(data)) return false
  if (TOOL_RULESET_MEMBERS.some((member) => member in data)) return true
  const rules = data["rules"]
  return isPlainObject(rules) && Object.values(rules).some((rule) => isPlainObject(rule) && "given" in rule)
}

/** True when an `extends` path names a tool ruleset: a URL, by its name, or by its content. */
export const isToolRuleset = async (file: string, io: LoaderIO): Promise<boolean> => {
  if (/^https?:/i.test(file) || TOOL_RULESET_NAME.test(file)) return true
  if (!RULE_FILE.test(file)) return false
  try {
    const text = await io.readFile(file)
    return isToolRulesetData(
      (extname(file).toLowerCase() === ".json" ? parseJson(text, file) : parseYaml(text, file)).data,
    )
  } catch {
    return false
  }
}

const modeOf = (mode: unknown): ExtendsMode => (mode === "all" || mode === "off" ? mode : "recommended")

/** The rule files of an `extends` path: the file, or the YAML and JSON files of a directory in code-point order. */
const filesAt = async (path: string, io: LoaderIO): Promise<readonly string[]> => {
  const names = await io.listDirectory(path)
  if (names === undefined) return [path]
  return names
    .filter((name) => RULE_FILE.test(name))
    .sort(codePointCompare)
    .map((name) => join(path, name))
}

/** Resolves one `extends` entry of `file` (`[name, mode]` tuples name built-in rulesets). */
export const extendsEntry = async (
  entry: unknown,
  file: string,
  io: LoaderIO,
): Promise<ExtendsEntry | { readonly kind: "invalid"; readonly message: string }> => {
  const list: readonly unknown[] | undefined = Array.isArray(entry) ? entry : undefined
  const name = String(list === undefined ? entry : list[0])
  const mode = modeOf(list?.[1])
  if (BUILTIN.test(name) && !/^https?:/i.test(name)) return { kind: "builtin", name, mode }
  const path = /^https?:/i.test(name) ? name : resolve(dirname(file), name)
  if (await isToolRuleset(path, io)) return { kind: "ruleset", file: path, mode }
  if (list !== undefined)
    return { kind: "invalid", message: "only built-in rulesets and tool ruleset files take an extends mode" }
  return { kind: "files", files: await filesAt(path, io) }
}
