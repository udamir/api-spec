// Validation of a `fast-lint.yaml` (or a rule file it extends) against the JSON Schema of the format, by
// `@fast-lint/validator`: one `RulesetValidationError` per offending value, with its path, the file and the range.

import { fromPointer, getProp, type JsonPath } from "@fast-lint/core"
import { SchemaValidator, type AjvError } from "@fast-lint/validator"
import { located, RulesetValidationError, type RulesetValidationErrorCode, type SourceContext } from "../errors.ts"
import { CONFIG_SCHEMA, RULES_FILE_SCHEMA } from "./schema.ts"

let validator: SchemaValidator | undefined

/** Keywords whose errors only summarize the errors of their subschemas. */
const SUMMARIES: ReadonlySet<string> = new Set(["if", "anyOf", "oneOf", "allOf"])

const CODES: Readonly<Record<string, RulesetValidationErrorCode>> = {
  rules: "invalid-rule-definition",
  extends: "invalid-extend-definition",
  apis: "invalid-override-definition",
  overrides: "invalid-override-definition",
}

/** The code of an error at `path`: severities and formats have their own, else by top-level member. */
export const codeOf = (path: readonly string[]): RulesetValidationErrorCode => {
  if (path.length === 1 && path[0] !== "extends") return "invalid-ruleset-definition"
  if (path.includes("severity") || (path[0] === "rules" && path.length === 2)) return "invalid-severity"
  if (path.includes("formats")) return "invalid-format"
  return CODES[path[0] ?? ""] ?? "invalid-ruleset-definition"
}

/** `#/rules/a/then: message`: messages name the place, as the location may be unknown. */
export const withPath = (path: JsonPath, message: string): string =>
  `#${path.map((segment) => `/${String(segment)}`).join("")}: ${message}`

const param = (error: AjvError, name: string): unknown => getProp(error.params, name)

/** The error's path (an unknown member is the path of that member) and message. */
const describe = (error: AjvError): { path: string[]; message: string } => {
  const path = fromPointer(error.instancePath)
  const extra = param(error, "additionalProperty")
  if (typeof extra === "string") return { path: [...path, extra], message: `unknown member "${extra}"` }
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
const significant = (errors: readonly AjvError[]): { path: string[]; message: string }[] => {
  const all = errors.map((error) => ({ ...describe(error), summary: SUMMARIES.has(error.keyword) }))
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
export const schemaErrors = (data: unknown, root: boolean, context: SourceContext): RulesetValidationError[] => {
  validator ??= new SchemaValidator({ unicodeRegExp: true })
  const outcome = validator.check(root ? CONFIG_SCHEMA : RULES_FILE_SCHEMA, data, { allErrors: true })
  if (outcome === null) return []
  /* v8 ignore next -- the schemas are fixed and compile; a compile issue would be a bug of this module */
  if (!Array.isArray(outcome)) throw new Error(`fast-lint.yaml schema: ${JSON.stringify(outcome)}`)
  return significant(outcome).map(({ path, message }) =>
    located(new RulesetValidationError(codeOf(path), withPath(path, message), path), context),
  )
}
