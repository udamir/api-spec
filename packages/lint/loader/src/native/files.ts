// Reading `fast-lint.yaml` and the rule files it extends: parse (YAML or JSON), validate against the format's schema,
// and resolve `extends` entries to built-in rulesets or rule files (a directory stands for its YAML and JSON files).

import { dirname, extname, join, resolve } from "node:path"
import { codePointCompare, errorMessage, FastLintError, isPlainObject, type JsonObject } from "@fast-lint/core"
import { parseJson, parseYaml } from "@fast-lint/adapters"
import { located, RulesetValidationError, type SourceContext } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { schemaErrors, withPath } from "./validate.ts"

/** A configuration or rule file, parsed and valid. */
export interface ConfigFile {
  readonly file: string
  readonly data: JsonObject
  readonly context: SourceContext
}

const RULE_FILE = /\.(?:ya?ml|json)$/i

/** Reads, parses and validates a file; `root` selects the configuration schema (else the rule file schema). */
export const readConfigFile = async (file: string, root: boolean, io: LoaderIO): Promise<ConfigFile> => {
  let text: string
  try {
    text = await io.readFile(file)
  } catch (error) {
    throw new FastLintError("ruleset-not-found", errorMessage(error), { cause: error })
  }
  const parsed = extname(file).toLowerCase() === ".json" ? parseJson(text, file) : parseYaml(text, file)
  const context: SourceContext = { source: file, locate: (path) => parsed.locate(path, false)?.range }
  const syntax = parsed.diagnostics.find((diagnostic) => diagnostic.severity === 0)
  if (syntax !== undefined)
    throw new AggregateError([
      located(new RulesetValidationError("generic-validation-error", syntax.message, []), context),
    ])
  if (!isPlainObject(parsed.data))
    throw new AggregateError([
      located(new RulesetValidationError("invalid-ruleset-definition", withPath([], "must be an object"), []), context),
    ])
  const errors = schemaErrors(parsed.data, root, context)
  if (errors.length > 0) throw new AggregateError(errors, `Invalid fast-lint configuration ${file}`)
  return { file, data: parsed.data, context }
}

export type ExtendsMode = "recommended" | "all" | "off"

/**
 * An `extends` entry: a built-in ruleset name with its mode, a Spectral ruleset (by path, with its mode), or rule
 * files (a file or the files of a directory).
 */
export type ExtendsEntry =
  | { readonly kind: "builtin"; readonly name: string; readonly mode: ExtendsMode }
  | { readonly kind: "ruleset"; readonly file: string; readonly mode: ExtendsMode }
  | { readonly kind: "files"; readonly files: readonly string[] }

const BUILTIN = /^[a-z][a-z0-9-]*:/
const SPECTRAL_NAME = /(?:^|[\\/])\.?spectral\.(?:ya?ml|json|[cm]?[jt]s)$|\.[cm]?[jt]s$/i
/** Members only a Spectral ruleset has. */
const SPECTRAL_MEMBERS = ["functions", "functionsDir", "aliases", "overrides", "parserOptions", "documentationUrl"]

/** True when a YAML or JSON file is a Spectral ruleset rather than a rule file: Spectral members or a rule with `given`. */
const isSpectralData = (data: unknown): boolean => {
  if (!isPlainObject(data)) return false
  if (SPECTRAL_MEMBERS.some((member) => member in data)) return true
  const rules = data["rules"]
  return isPlainObject(rules) && Object.values(rules).some((rule) => isPlainObject(rule) && "given" in rule)
}

/** True when an `extends` path names a Spectral ruleset: by its name (`.spectral.*`, JavaScript), or by its content. */
export const isSpectralRuleset = async (file: string, io: LoaderIO): Promise<boolean> => {
  if (/^https?:/i.test(file) || SPECTRAL_NAME.test(file)) return true
  if (!RULE_FILE.test(file)) return false
  try {
    const text = await io.readFile(file)
    return isSpectralData(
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
  if (await isSpectralRuleset(path, io)) return { kind: "ruleset", file: path, mode }
  if (list !== undefined)
    return { kind: "invalid", message: "only built-in and Spectral rulesets take an extends mode" }
  return { kind: "files", files: await filesAt(path, io) }
}
