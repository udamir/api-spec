// Rules of `aspec-lint.yaml` defined in JavaScript or TypeScript modules (`rules: { name: { module: ./rules.ts } }`):
// tree rules written with `defineRule` (the rule API of `@api-spec/lint/rule`), such as the TypeScript `aspec lint convert
// --emit ts` writes. A module is imported once (through the module hook, so `@api-spec/lint/rule`, `@api-spec/lint/compat`
// and Spectral's packages resolve to the running linter); its default export is a definition or a list of them, and the
// definition whose `id` is the rule's name becomes a native rule of the IR that runs on the tree engine.

import { dirname, resolve } from "node:path"
import {
  errorMessage,
  isPlainObject,
  toSeverity,
  type Format,
  type NativeRule,
  type Options,
  type RuleDefinition,
} from "@api-spec/lint-core"
import { FAMILY_FORMATS } from "@api-spec/lint-functions/assert"
import { aas2, aas3, arazzo1_0, oas2, oas3, oas3_0, oas3_1, oas3_2 } from "@api-spec/lint-model"
import type { RulesetValidationError } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { errorAt, type Operation } from "./collect.ts"

type Define = Extract<Operation, { kind: "define" }>

const SEVERITY_LABELS: ReadonlySet<unknown> = new Set(["error", "warn", "info", "hint"])

/** A value that has the shape of a rule definition (its id and severity; the engine checks the rest). */
const isDefinition = (value: unknown): value is RuleDefinition =>
  isPlainObject(value) && typeof value["id"] === "string" && SEVERITY_LABELS.has(value["severity"])

/** The definitions a module exports: its default export, a definition or a list of them. */
const definitionsOf = (exported: unknown): readonly RuleDefinition[] =>
  (Array.isArray(exported) ? exported : [exported]).filter(isDefinition)

/** The module file of a rule (relative to the file that names it). */
const moduleFile = (operation: Define): string =>
  resolve(dirname(operation.place.context.source), String(operation.definition["module"]))

/**
 * Imports the modules the rule definitions name (each once) and gives every such definition the module's rule of its
 * name (`rule`); a module that does not load, or has no rule of that name, is an error at the definition.
 */
export const loadRuleModules = async (
  operations: readonly Operation[],
  io: LoaderIO,
  errors: RulesetValidationError[],
): Promise<Operation[]> => {
  const modules = new Map<string, Promise<unknown>>()
  const out: Operation[] = []
  for (const operation of operations) {
    if (operation.kind !== "define" || !("module" in operation.definition)) {
      out.push(operation)
      continue
    }
    const file = moduleFile(operation)
    let loaded = modules.get(file)
    if (loaded === undefined) modules.set(file, (loaded = io.importModule(file)))
    try {
      const rule = definitionsOf(await loaded).find((definition) => definition.id === operation.name)
      if (rule === undefined) throw new Error(`it defines no rule "${operation.name}"`)
      out.push({ ...operation, rule })
    } catch (error) {
      const message = `rule module ${String(operation.definition["module"])}: ${errorMessage(error)}`
      errors.push(errorAt(operation.place, message, "invalid-rule-definition"))
    }
  }
  return out
}

const SEVERITIES = { error: 0, warn: 1, info: 2, hint: 3 } as const

const VERSION_FORMATS: Readonly<Record<string, Format>> = {
  oas2,
  oas3_0,
  oas3_1,
  oas3_2,
  async2: aas2,
  async3: aas3,
  arazzo1: arazzo1_0,
}

const OAS3 = ["oas3_0", "oas3_1", "oas3_2"]

/** The formats of catalog versions: every OpenAPI 3 version is `oas3`; null when a version has none (any format). */
const versionFormats = (versions: readonly string[]): readonly Format[] | null => {
  const rest = new Set(versions)
  const formats: Format[] = []
  if (OAS3.every((version) => rest.has(version))) {
    formats.push(oas3)
    for (const version of OAS3) rest.delete(version)
  }
  for (const version of rest) {
    const format = VERSION_FORMATS[version]
    if (format === undefined) return null
    formats.push(format)
  }
  return formats
}

/**
 * The formats a module's rule registers and runs on: those of its versions, else of its families (a family's major
 * formats), else none named (`null`: any format). In a configuration that imports vendor files they join the
 * registered formats, as a declarative rule's `formats` do.
 */
const formatsOf = (rule: RuleDefinition): readonly Format[] | null => {
  if (rule.versions !== undefined) return versionFormats(rule.versions)
  if (rule.families === undefined) return null
  const formats: Format[] = []
  for (const family of rule.families) {
    const known = FAMILY_FORMATS[family]
    if (known === undefined) return null
    formats.push(...known)
  }
  return formats
}

/**
 * The native rule of a module's definition: a tree rule with the definition's severity (or the configuration's; `off`
 * disables it) and its option defaults with the configuration's options over them. Its results are the reports'
 * messages as they are (`{{error}}`): the description is metadata, not the message.
 */
export const moduleRule = (operation: Define, rule: RuleDefinition): NativeRule => {
  const setting = operation.definition["severity"]
  const severity = setting === undefined ? SEVERITIES[rule.severity] : toSeverity(setting)
  const configured = operation.definition["options"]
  const options: Options = { ...rule.options?.defaults, ...(isPlainObject(configured) ? configured : {}) }
  return {
    type: "native",
    name: operation.name,
    description: rule.description ?? null,
    message: "{{error}}",
    severity: severity === -1 ? SEVERITIES[rule.severity] : severity,
    ...(severity === -1 ? { enabled: false } : {}),
    recommended: true,
    formats: formatsOf(rule),
    documentationUrl: rule.documentationUrl ?? null,
    on: [],
    needs: "raw",
    options,
    families: null,
    ...(rule.locations === undefined ? {} : { locations: rule.locations }),
    route: "tree",
    tree: rule,
  }
}
