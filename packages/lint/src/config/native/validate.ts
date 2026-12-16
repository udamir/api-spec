// Validation of a `aspec-lint.yaml` (or a rule file it extends) against the JSON Schema of the format, by
// `@api-spec/jv`: one `ConfigError` per offending value, with its path, the file and the range.

import { fromPointer, getPath, getProp, type JsonPath } from "../../core/index.ts"
import { SchemaValidator, type ValidationError } from "@api-spec/jv"
import { located, ConfigError, type ConfigErrorCode, type SourceContext } from "../errors.ts"
import { DIALECT_ERROR, unknownFormat } from "../../rules/assert/index.ts"
import { CONFIG_SCHEMA, RULES_FILE_SCHEMA } from "./schema.ts"

let validator: SchemaValidator | undefined

/** Keywords whose errors only summarize the errors of their subschemas. */
const SUMMARIES: ReadonlySet<string> = new Set(["if", "anyOf", "oneOf", "allOf"])

const CODES: Readonly<Record<string, ConfigErrorCode>> = {
  rules: "invalid-rule",
  extends: "invalid-extends",
  apis: "invalid-scope",
  overrides: "invalid-scope",
}

/** The code of an error at `path`: severities and formats have their own, else by top-level member. */
export const codeOf = (path: readonly string[]): ConfigErrorCode => {
  if (path.length === 1 && path[0] !== "extends") return "invalid-configuration"
  if (path.includes("severity") || (path[0] === "rules" && path.length === 2)) return "invalid-severity"
  if (path.includes("formats")) return "invalid-format"
  return CODES[path[0] ?? ""] ?? "invalid-configuration"
}

/** `#/rules/a/then: message`: messages name the place, as the location may be unknown. */
export const withPath = (path: JsonPath, message: string): string =>
  `#${path.map((segment) => `/${String(segment)}`).join("")}: ${message}`

const param = (error: ValidationError, name: string): unknown => getProp(error.params, name)

/** True for the path of a rule definition (`rules/<name>`). */
const isRulePath = (path: readonly string[]): boolean => path.length === 2 && path[0] === "rules"

/**
 * The error's path (an unknown member is the path of that member) and message: a rule's `dialect` and an unknown
 * name in `formats` have their own.
 */
const describe = (error: ValidationError, data: unknown): { path: string[]; message: string } => {
  const path = fromPointer(error.instancePath)
  const extra = param(error, "additionalProperty")
  if (extra === "dialect" && isRulePath(path)) return { path: [...path, extra], message: DIALECT_ERROR }
  if (typeof extra === "string") return { path: [...path, extra], message: `unknown member "${extra}"` }
  if (error.keyword === "enum" && path.at(-2) === "formats")
    return { path, message: unknownFormat(getPath(data, path)) }
  const allowed = param(error, "allowedValues")
  const list =
    Array.isArray(allowed) && allowed.length <= 12
      ? `: ${allowed.map((value) => JSON.stringify(value)).join(", ")}`
      : ""
  return { path, message: [error.message, list].join("") }
}

const isWithin = (path: readonly string[], prefix: readonly string[]): boolean =>
  path.length >= prefix.length && prefix.every((segment, index) => path[index] === segment)

/**
 * The errors worth reporting: a summary error (`if`, `anyOf`, …) only where no detailed error is at or below its
 * path, then one error per path where no error is deeper.
 */
const significant = (errors: readonly ValidationError[], data: unknown): { path: string[]; message: string }[] => {
  const all = errors.map((error) => ({ ...describe(error, data), summary: SUMMARIES.has(error.keyword) }))
  const kept = all.filter(
    (error) => !error.summary || !all.some((other) => !other.summary && isWithin(other.path, error.path)),
  )
  const seen = new Set<string>()
  return kept.filter(({ path }) => {
    const key = path.join("\u0000")
    const deeper = kept.some((other) => other.path.length > path.length && isWithin(other.path, path))
    if (deeper || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The validation errors of a configuration (`root`) or rule file, located in the file. */
export const schemaErrors = (data: unknown, root: boolean, context: SourceContext): ConfigError[] => {
  validator ??= new SchemaValidator({ unicodeRegExp: true })
  const outcome = validator.check(root ? CONFIG_SCHEMA : RULES_FILE_SCHEMA, data, { allErrors: true })
  if (outcome === null) return []
  /* v8 ignore next -- the schemas are fixed and compile; a compile issue would be a bug of this module */
  if (!Array.isArray(outcome)) throw new Error(`aspec-lint.yaml schema: ${JSON.stringify(outcome)}`)
  return significant(outcome, data).map(({ path, message }) =>
    located(new ConfigError(codeOf(path), withPath(path, message), path), context),
  )
}
