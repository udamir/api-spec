// spectral-core's rule schema (meta/rule.schema.json, shared.json, js-extensions.json): the errors Ajv reports for a
// rule definition, a `given`, a `then` and a list of formats, in Ajv's order.

import { SchemaValidator } from "@fast-lint/validator"
import { aliasErrors, functionErrors } from "./runtime.ts"
import {
  checkAdditional,
  checkBoolean,
  checkSeverity,
  checkString,
  child,
  isObjectType,
  PATH_MESSAGE,
  report,
  reportRuntime,
  typeError,
  type Check,
} from "./report.ts"

const urls = new SchemaValidator()
const URL_SCHEMA = { type: "string", format: "url" }

/** A `documentationUrl`: a string in ajv-formats' `url` format (its errorMessage replaces the other errors). */
export const checkUrl = (check: Check, value: unknown, path: string): void => {
  if (urls.check(URL_SCHEMA, value, { dialect: "draft2020-12" }) !== null)
    report(check, path, "errorMessage", "must be a valid URL")
}

/** shared#formats: an array of format functions. */
export const checkFormats = (check: Check, value: unknown, path: string): void => {
  if (!Array.isArray(value)) {
    report(check, path, "errorMessage", "must be an array of formats")
    return
  }
  value.forEach((format: unknown, index) => {
    if (typeof format !== "function") report(check, child(path, index), "errorMessage", "must be a valid format")
  })
}

/**
 * shared PathExpression: `$…`, or `#Alias…` that resolves. The alias check of an array item reports at the array
 * (`runtimePath`): Ajv runs the compiled path-expression schema with the array's instance path.
 */
export const checkExpression = (check: Check, value: unknown, path: string, runtimePath = path): void => {
  if (typeof value === "string" && value.startsWith("#"))
    reportRuntime(check, runtimePath, aliasErrors(check.root, value, runtimePath))
  else if (typeof value !== "string" || !value.startsWith("$")) report(check, path, "errorMessage", PATH_MESSAGE)
}

/** shared#arrayish-given: a non-empty array of path expressions. */
export const checkArrayishGiven = (check: Check, value: unknown, path: string): void => {
  if (!Array.isArray(value)) {
    typeError(check, path, "array")
    return
  }
  value.forEach((item: unknown, index) => {
    checkExpression(check, item, child(path, index), path)
  })
  if (value.length === 0) report(check, path, "errorMessage", "must be a non-empty array of expressions")
}

/** shared#given: an expression or a non-empty array of them. */
const checkGiven = (check: Check, value: unknown, path: string): void => {
  if (Array.isArray(value)) checkArrayishGiven(check, value, path)
  else checkExpression(check, value, path)
}

/** rule.schema `Then`: an object with a function (checked at run time) and an optional string `field`. */
const checkThenItem = (check: Check, value: unknown, path: string): void => {
  if (!isObjectType(value)) {
    typeError(check, path, "object")
    return
  }
  const field: unknown = Reflect.get(value, "field")
  if (field !== undefined) checkString(check, field, child(path, "field"))
  const options: unknown = Reflect.get(value, "functionOptions")
  reportRuntime(check, path, functionErrors(Reflect.get(value, "function"), options ?? null, path))
  if (Reflect.get(value, "function") === undefined)
    report(check, path, "required", "must have required property 'function'")
}

const checkThen = (check: Check, value: unknown, path: string): void => {
  if (!Array.isArray(value)) {
    checkThenItem(check, value, path)
    return
  }
  value.forEach((item: unknown, index) => {
    checkThenItem(check, item, child(path, index))
  })
}

const checkTags = (check: Check, value: unknown, path: string): void => {
  if (!Array.isArray(value)) {
    typeError(check, path, "array")
    return
  }
  value.forEach((tag: unknown, index) => {
    checkString(check, tag, child(path, index))
  })
}

const checkType = (check: Check, value: unknown, path: string): void => {
  if (value !== "style" && value !== "validation")
    report(check, path, "errorMessage", 'allowed types are "style" and "validation"')
}

const checkExtensions = (check: Check, value: unknown, path: string): void => {
  if (!isObjectType(value)) typeError(check, path, "object")
}

type Checker = (check: Check, value: unknown, path: string) => void

/** The rule properties in the schema's order. */
const PROPERTIES: readonly (readonly [string, Checker])[] = [
  ["description", checkString],
  ["documentationUrl", checkUrl],
  ["recommended", checkBoolean],
  ["given", checkGiven],
  ["resolved", checkBoolean],
  ["severity", checkSeverity],
  ["message", checkString],
  ["tags", checkTags],
  ["formats", checkFormats],
  ["then", checkThen],
  ["type", checkType],
  ["extensions", checkExtensions],
]

const KNOWN = { known: new Set(PROPERTIES.map(([name]) => name)), extensions: true }

const checkRuleObject = (check: Check, rule: object, path: string): void => {
  checkAdditional(check, rule, path, KNOWN)
  for (const [name, checker] of PROPERTIES) {
    const value: unknown = Reflect.get(rule, name)
    if (value !== undefined) checker(check, value, child(path, name))
  }
  if (Reflect.get(rule, "given") === undefined || Reflect.get(rule, "then") === undefined)
    report(check, path, "errorMessage", 'the rule must have at least "given" and "then" properties')
}

const RULE_VALUES: ReadonlySet<unknown> = new Set([true, false, "error", "warn", "info", "hint", "off"])

/** rule.schema: a rule object, a severity name or a boolean. */
export const checkRule = (check: Check, rule: unknown, path: string): void => {
  if (isObjectType(rule)) checkRuleObject(check, rule, path)
  else if (!RULE_VALUES.has(rule)) report(check, path, "enum", "must be equal to one of the allowed values")
}
