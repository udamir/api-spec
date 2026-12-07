// The error objects of the ruleset schema check: what Ajv reports for spectral-core's ruleset schema (instance path,
// keyword, message) and the runtime errors of its `x-spectral-runtime` keyword (functions and aliases).

import { escapePointerToken } from "@api-spec/lint-core"
import type { RulesetValidationError } from "../errors.ts"

export interface SchemaError {
  /** Ajv's instance path (`/rules/my-rule/given`). */
  readonly instancePath: string
  readonly keyword: string
  readonly message: string
  /** The errors a runtime check produced (keyword `x-spectral-runtime`). */
  readonly errors?: readonly RulesetValidationError[]
}

/** The ruleset being validated (alias lookups read it) and the errors found so far. */
export interface Check {
  readonly root: unknown
  readonly errors: SchemaError[]
}

export const SEVERITY_MESSAGE = 'the value has to be one of: 0, 1, 2, 3 or "error", "warn", "info", "hint", "off"'

export const PATH_MESSAGE =
  "must be a valid JSON Path expression or a reference to the existing Alias optionally paired with a JSON Path expression subset"

export const child = (path: string, key: string | number): string => `${path}/${escapePointerToken(String(key))}`

export const report = (check: Check, instancePath: string, keyword: string, message: string): void => {
  check.errors.push({ instancePath, keyword, message })
}

export const reportRuntime = (check: Check, instancePath: string, errors: readonly RulesetValidationError[]): void => {
  if (errors.length > 0) check.errors.push({ instancePath, keyword: "x-spectral-runtime", message: "", errors })
}

/** Ajv's `type: "object"`: a non-null value of type object that is not an array. */
export const isObjectType = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Own enumerable keys of an object as Ajv iterates them. */
export const keysOf = (value: object): string[] => Object.keys(value)

/** Ajv's `type` keyword error. */
export const typeError = (check: Check, path: string, type: string): void => {
  report(check, path, "type", `must be ${type}`)
}

const SEVERITIES: ReadonlySet<unknown> = new Set([-1, 0, 1, 2, 3, "error", "warn", "info", "hint", "off"])

/** spectral-core's shared `Severity` (its errorMessage replaces the oneOf errors). */
export const checkSeverity = (check: Check, value: unknown, path: string): void => {
  if (!SEVERITIES.has(value)) report(check, path, "errorMessage", SEVERITY_MESSAGE)
}

export const checkString = (check: Check, value: unknown, path: string): void => {
  if (typeof value !== "string") typeError(check, path, "string")
}

export const checkBoolean = (check: Check, value: unknown, path: string): void => {
  if (typeof value !== "boolean") typeError(check, path, "boolean")
}

/** Unknown members of an object (members starting with `x-` are allowed where the schema says so). */
export const checkAdditional = (
  check: Check,
  value: object,
  path: string,
  allowed: { readonly known: ReadonlySet<string>; readonly extensions: boolean },
): void => {
  for (const key of keysOf(value)) {
    if (allowed.known.has(key) || (allowed.extensions && key.startsWith("x-"))) continue
    report(check, path, "additionalProperties", "must NOT have additional properties")
  }
}
