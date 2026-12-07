// Reading a vacuum ruleset (vacuum 0.43.0 `rulesets.go`, `remote_ruleset.go`): a Spectral-format YAML or JSON file
// with vacuum's members (`id`, `category`, `howToFix`, `type` on rules), its `extends` normalised as vacuum does
// (`GetExtendsValue`: a name, or `[name, mode]` pairs) and the rule definitions of extended ruleset files merged under
// its own (`mergeRuleDefinition`: the extending file wins; its severity applied to an inherited rule definition).

import { dirname, resolve } from "node:path"
import { parseJson, parseYaml } from "@api-spec/lint-adapters"
import { AspecLintError, errorMessage, isPlainObject, type JsonObject } from "@api-spec/lint-core"
import type { LoaderIO } from "../io.ts"
import { checkRemote, isUrl } from "../migrate/locate.ts"
import { BUILTIN_NAMES, type ExtendsMap } from "./builtins.ts"

/** A vacuum ruleset file read, with the files it extends merged in. */
export interface VacuumRuleset {
  readonly file: string
  /** Every file read. */
  readonly files: readonly string[]
  /** The root file's `extends` (vacuum's built-in sets). */
  readonly extends: ExtendsMap
  /** The `extends` of each extended file, whose built-in OpenAPI and Arazzo sets vacuum adds. */
  readonly external: readonly ExtendsMap[]
  /** Rule definitions: a severity, `off`, a boolean or a rule object, the extending file's over extended ones. */
  readonly rules: ReadonlyMap<string, unknown>
  /** The root file's `aliases` and `formats`, for its custom rules. */
  readonly aliases: JsonObject | undefined
  readonly formats: readonly unknown[] | undefined
  readonly notes: readonly string[]
}

export interface VacuumReadOptions {
  readonly io: LoaderIO
  readonly allowRemote?: boolean | readonly string[]
}

/** vacuum's `GetExtendsValue`. */
export const extendsMapOf = (value: unknown): Map<string, string> => {
  const map = new Map<string, string>()
  if (typeof value === "string") map.set(value, value)
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item === "string") map.set(item, item)
    else if (Array.isArray(item) && item.length === 2 && typeof item[0] === "string" && typeof item[1] === "string")
      map.set(item[0], item[1])
  }
  return map
}

const SEVERITIES = new Set(["error", "warn", "info", "hint"])

/** vacuum's `mergeRuleDefinition` of a definition in the extending file over an inherited one. */
export const mergeDefinition = (own: unknown, inherited: unknown): unknown => {
  if (own === undefined) return inherited
  if (own === true && isPlainObject(inherited)) return inherited
  if (typeof own === "string" && SEVERITIES.has(own) && isPlainObject(inherited)) return { ...inherited, severity: own }
  return own
}

const readData = async (file: string, options: VacuumReadOptions): Promise<JsonObject> => {
  let text: string
  try {
    text = isUrl(file) ? (await options.io.fetchText(file)).text : await options.io.readFile(file)
  } catch (error) {
    throw new AspecLintError("ruleset-not-found", errorMessage(error), { cause: error })
  }
  const parsed = file.endsWith(".json") ? parseJson(text, file) : parseYaml(text, file)
  const syntax = parsed.diagnostics.find((diagnostic) => diagnostic.severity === 0)
  if (syntax !== undefined) throw new AspecLintError("ruleset-invalid", `${file}: ${syntax.message}`)
  if (!isPlainObject(parsed.data)) throw new AspecLintError("ruleset-invalid", `${file}: a vacuum ruleset is an object`)
  return parsed.data
}

/** The ruleset files an `extends` names (anything but vacuum's built-in names), resolved against the file. */
const extendedFiles = (extendsMap: ExtendsMap, file: string): string[] =>
  [...extendsMap.keys()]
    .filter((name) => !BUILTIN_NAMES.has(name))
    .map((name) =>
      isUrl(name) || isUrl(file) ? new URL(name, isUrl(file) ? file : undefined).href : resolve(dirname(file), name),
    )

interface Session {
  readonly options: VacuumReadOptions
  readonly files: string[]
  readonly external: ExtendsMap[]
  readonly rules: Map<string, unknown>
  readonly notes: string[]
}

/** Merges an extended file (and the files it extends) under the rules read so far. */
const mergeExtended = async (file: string, session: Session, visited: readonly string[]): Promise<void> => {
  if (visited.includes(file)) return
  if (isUrl(file)) checkRemote(file, session.options.allowRemote ?? false)
  session.files.push(file)
  const data = await readData(file, session.options)
  const extendsMap = extendsMapOf(data["extends"])
  session.external.push(extendsMap)
  for (const [name, value] of Object.entries(isPlainObject(data["rules"]) ? data["rules"] : {}))
    session.rules.set(name, mergeDefinition(session.rules.get(name), value))
  for (const extended of extendedFiles(extendsMap, file)) await mergeExtended(extended, session, [...visited, file])
}

/** Reads a vacuum ruleset and the ruleset files it extends. */
export const readVacuumRuleset = async (file: string, options: VacuumReadOptions): Promise<VacuumRuleset> => {
  const data = await readData(file, options)
  const rules = data["rules"]
  if (rules !== undefined && !isPlainObject(rules))
    throw new AspecLintError("ruleset-invalid", `${file}: "rules" must be an object`)
  const extendsMap = extendsMapOf(data["extends"])
  const session: Session = {
    options,
    files: [file],
    external: [],
    rules: new Map(Object.entries(rules ?? {})),
    notes: [],
  }
  for (const extended of extendedFiles(extendsMap, file)) await mergeExtended(extended, session, [file])
  const aliases = data["aliases"]
  const formats = data["formats"]
  return {
    file,
    files: session.files,
    extends: extendsMap,
    external: session.external,
    rules: session.rules,
    aliases: isPlainObject(aliases) ? aliases : undefined,
    formats: Array.isArray(formats) ? formats : undefined,
    notes: session.notes,
  }
}
