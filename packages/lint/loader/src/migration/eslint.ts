// `aspec lint migrate` from ESLint configurations that use graphql-eslint (design chapter 16 §16.6.7, stage TG): the
// `@graphql-eslint/*` settings of an `.eslintrc.{json,yaml,yml}` (`extends`, `rules`, the `overrides` for GraphQL files)
// or of a flat config (`eslint.config.*`, imported), and the schema graphql-config names (`.graphqlrc`, `parserOptions`),
// written as an `aspec-lint.yaml`: graphql-eslint's presets as `graphql-eslint:*` presets, rules by their
// `@graphql-eslint/` ids in ESLint's `[severity, options]` shape, the schema as an `apis` entry. A setting aspec lint
// cannot run (an operation rule, a `naming-convention` selector outside the certified subset) is dropped with a note.

import { basename, join, resolve } from "node:path"
import { AspecLintError, errorMessage, isPlainObject } from "@api-spec/lint-core"
import { parseJson, parseYaml } from "@api-spec/lint-adapters"
import type { NativeRuleImplementation } from "@api-spec/lint-functions/native"
import { resolveRuleId, type Catalog } from "@api-spec/lint-rulesets"
import type { LoaderIO } from "../io.ts"
import { relativePath } from "./paths.ts"
import { renderConfig, type MigrationConfig } from "./render.ts"
import type { MigrationResult, MigrationSource } from "./types.ts"

const ESLINTRC = /^\.eslintrc(?:\.(?:json|ya?ml))?$/
const FLAT = /^eslint\.config\.[cm]?[jt]s$/
const PREFIX = "@graphql-eslint/"
const CONFIGS = ["schema-recommended", "schema-all", "schema-relay"]
const GRAPHQL_CONFIGS = [".graphqlrc", ".graphqlrc.json", ".graphqlrc.yaml", ".graphqlrc.yml", "graphql.config.json"]
const SEVERITIES: Readonly<Record<string, string>> = { 0: "off", 1: "warn", 2: "error" }

/** True for an ESLint configuration file name (`.eslintrc.*`, `eslint.config.*`). */
export const isEslintConfig = (file: string): boolean => ESLINTRC.test(basename(file)) || FLAT.test(basename(file))

/** What the configuration sets for graphql-eslint. */
interface Collected {
  readonly presets: string[]
  readonly rules: Record<string, unknown>
  schema: string | undefined
}

/** A value with regular expressions as `/…/flags` strings (what `aspec-lint.yaml` reads). */
const plain = (value: unknown): unknown => {
  if (value instanceof RegExp) return String(value)
  if (Array.isArray(value)) return value.map(plain)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]))
}

/** An ESLint rule setting as `aspec-lint.yaml` writes it: a severity name, or `[severity, options]`. */
const setting = (value: unknown): unknown => {
  const [severity, options] = Array.isArray(value) ? (value as unknown[]) : [value]
  const name = SEVERITIES[String(severity)] ?? severity
  return options === undefined ? name : [name, plain(options)]
}

/** A graphql-eslint config an `extends` entry names (`plugin:@graphql-eslint/schema-all`). */
const presetOf = (entry: unknown): string | undefined => {
  const config = typeof entry === "string" ? /^plugin:@graphql-eslint\/(?:flat\/)?(.+)$/.exec(entry)?.[1] : undefined
  return config !== undefined && CONFIGS.includes(config) ? `graphql-eslint:${config}` : undefined
}

const schemaOf = (options: unknown): string | undefined => {
  if (!isPlainObject(options)) return undefined
  const config = options["graphQLConfig"]
  const schema = isPlainObject(config) ? config["schema"] : options["schema"]
  return typeof schema === "string" ? schema : undefined
}

/** The graphql-eslint configs an `extends` names. */
const collectPresets = (extended: unknown, into: Collected): void => {
  const entries: readonly unknown[] = Array.isArray(extended) ? extended : [extended]
  for (const entry of entries) {
    const preset = presetOf(entry)
    if (preset !== undefined && !into.presets.includes(preset)) into.presets.push(preset)
  }
}

/** One configuration object (an `.eslintrc`, one of its overrides, a flat config entry). */
const collectObject = (config: unknown, into: Collected): void => {
  if (!isPlainObject(config)) return
  collectPresets(config["extends"], into)
  const rules = config["rules"]
  if (isPlainObject(rules))
    for (const [id, value] of Object.entries(rules)) if (id.startsWith(PREFIX)) into.rules[id] = setting(value)
  const language = config["languageOptions"]
  into.schema = schemaOf(isPlainObject(language) ? language["parserOptions"] : config["parserOptions"]) ?? into.schema
  const overrides = config["overrides"]
  if (Array.isArray(overrides)) for (const override of overrides) collectObject(override, into)
}

/** The configuration objects of a flat config module (an array, an object, or a promise of either). */
const flatConfigs = async (file: string, io: LoaderIO): Promise<readonly unknown[]> => {
  let value: unknown
  try {
    value = await io.importModule(file)
  } catch (error) {
    throw new AspecLintError("ruleset-invalid", `${file} cannot be imported: ${errorMessage(error)}`)
  }
  const configs: unknown = await value
  const list: readonly unknown[] = Array.isArray(configs) ? configs : [configs]
  return list
}

/** A JSON or YAML configuration file's data (YAML for a name without extension); undefined when it cannot be read. */
const readConfig = async (file: string, io: LoaderIO): Promise<unknown> => {
  let text: string
  try {
    text = await io.readFile(file)
  } catch {
    return undefined
  }
  return (file.endsWith(".json") ? parseJson(text, file) : parseYaml(text, file)).data
}

/** The schema graphql-config names in a directory (`.graphqlrc*`, `graphql.config.json`). */
const graphqlConfigSchema = async (directory: string, io: LoaderIO): Promise<string | undefined> => {
  for (const name of GRAPHQL_CONFIGS) {
    const data = await readConfig(join(directory, name), io)
    const schema = isPlainObject(data) ? data["schema"] : undefined
    if (typeof schema === "string") return schema
  }
  return undefined
}

const collect = async (source: MigrationSource, io: LoaderIO, into: Collected): Promise<void> => {
  if (FLAT.test(basename(source.file))) {
    for (const config of await flatConfigs(source.file, io)) collectObject(config, into)
    return
  }
  const data = await readConfig(source.file, io)
  if (data === undefined) throw new AspecLintError("ruleset-not-found", `${source.file} cannot be read`)
  collectObject(data, into)
}

/** Checks each setting: one aspec lint cannot run is dropped, with the reason. */
export type SettingCheck = (id: string, setting: unknown) => string | undefined

/** The `apis` entry of the schema: one document, or a glob. */
const apiOf = (schema: string): Readonly<Record<string, string>> =>
  /[*?{[]/.test(schema) ? { name: "graphql", glob: schema } : { name: "graphql", entry: schema }

export interface EslintMigration {
  readonly cwd: string
  readonly sources: readonly MigrationSource[]
  readonly io: LoaderIO
  readonly check: SettingCheck
}

/** The `aspec-lint.yaml` of ESLint configurations. */
export const migrateEslint = async ({ cwd, sources, io, check }: EslintMigration): Promise<MigrationResult> => {
  const collected: Collected = { presets: [], rules: {}, schema: undefined }
  for (const source of sources) await collect(source, io, collected)
  collected.schema ??= await graphqlConfigSchema(cwd, io)
  const notes: string[] = []
  const rules: Record<string, unknown> = {}
  for (const [id, value] of Object.entries(collected.rules)) {
    const problem = check(id, value)
    if (problem === undefined) rules[id] = value
    else notes.push(`${id} is not migrated: ${problem}`)
  }
  const config: MigrationConfig = {
    ...(collected.presets.length === 0 ? {} : { extends: collected.presets }),
    ...(Object.keys(rules).length === 0 ? {} : { rules }),
    ...(collected.schema === undefined ? {} : { apis: [apiOf(collected.schema)] }),
  }
  const from = sources.map((source) => relativePath(cwd, source.file)).join(", ")
  const text = renderConfig(config, [
    `aspec lint configuration migrated from ${from} by \`aspec lint migrate\`.`,
    "graphql-eslint's schema rules run natively with graphql-eslint's messages (its @graphql-eslint/ ids and presets).",
  ])
  return {
    file: resolve(cwd, "aspec-lint.yaml"),
    config,
    text,
    sources,
    ignoreFiles: [],
    rules: [],
    custom: [],
    notes,
    written: false,
  }
}

/**
 * The check of a graphql-eslint setting: its id must name a catalog rule (graphql-eslint's operation rules are not
 * ported), its options must be ones the rule takes (a `naming-convention` selector outside the certified subset is not).
 */
export const graphqlSettingCheck =
  (catalog: Catalog, rules: Readonly<Record<string, NativeRuleImplementation>>): SettingCheck =>
  (id, value) => {
    const rule = resolveRuleId(catalog, "graphql-eslint", id)?.targets[0]?.rule.id
    const implementation = rule === undefined ? undefined : rules[rule]
    if (implementation === undefined)
      return "aspec lint has no such GraphQL schema rule (operation rules are not ported)"
    const options = Array.isArray(value) ? (value as unknown[])[1] : undefined
    try {
      implementation.create({
        profile: "graphql-eslint",
        options: isPlainObject(options) ? options : {},
        facets: [null],
      })
    } catch (error) {
      return errorMessage(error)
    }
    return undefined
  }
