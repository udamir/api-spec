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

/** An `extends` entry: a built-in ruleset name with its mode, or a rule file or directory. */
export type ExtendsEntry =
  | { readonly kind: "builtin"; readonly name: string; readonly mode: "recommended" | "all" | "off" }
  | { readonly kind: "files"; readonly files: readonly string[] }

const BUILTIN = /^[a-z][a-z0-9-]*:/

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
  const mode: unknown = list?.[1]
  if (BUILTIN.test(name))
    return { kind: "builtin", name, mode: mode === "all" || mode === "off" ? mode : "recommended" }
  if (list !== undefined) return { kind: "invalid", message: "only built-in rulesets take an extends mode" }
  return { kind: "files", files: await filesAt(resolve(dirname(file), name), io) }
}
