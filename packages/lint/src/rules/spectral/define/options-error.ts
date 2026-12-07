// Errors of function options, with the codes, messages and paths of spectral-core's `RulesetValidationError` and
// `RulesetFunctionValidationError` (createRulesetFunction's validator).

import { printDotPath, type FunctionOptionsErrorShape } from "../../../core/index.ts"
import { printValue } from "../print.ts"
import type { LiteError } from "../schema-lite/types.ts"

/** An invalid function option; `path` starts with `functionOptions`, as in Spectral's ruleset errors. */
export class FunctionOptionsError extends Error implements FunctionOptionsErrorShape {
  readonly code = "invalid-function-options"
  readonly path: readonly string[]

  constructor(message: string, path: readonly string[]) {
    super(message)
    this.name = "FunctionOptionsError"
    this.path = path
  }
}

const segments = (instancePath: string): string[] => instancePath.slice(1).split("/")

const param = (error: LiteError, name: string): string => String(error.params[name])

const withPath = (error: LiteError, name: string): string =>
  error.instancePath === "" ? name : printDotPath([...segments(error.instancePath), name])

const MESSAGES: Readonly<Record<string, (fn: string, error: LiteError) => string>> = {
  type: (fn, error) => {
    const type = error.params["type"]
    const values = Array.isArray(type) ? type.join(", ") : String(type)
    return `"${fn}" function and its "${printDotPath(segments(error.instancePath))}" option accepts only the following types: ${values}`
  },
  required: (fn, error) => `"${fn}" function is missing "${withPath(error, param(error, "missingProperty"))}" option`,
  additionalProperties: (fn, error) =>
    `"${fn}" function does not support "${withPath(error, param(error, "additionalProperty"))}" option`,
  enum: (fn, error) => {
    const allowed: unknown[] = []
    const values = allowed.concat(error.params["allowedValues"]).map(printValue).join(", ")
    return `"${fn}" function and its "${printDotPath(segments(error.instancePath))}" option accepts only the following values: ${values}`
  },
}

/** Spectral's `RulesetFunctionValidationError` for one Ajv error of the options schema. */
export const optionsError = (fn: string, error: LiteError): FunctionOptionsError => {
  const path = ["functionOptions", ...(error.instancePath === "" ? [] : segments(error.instancePath))]
  if (error.keyword === "additionalProperties") path.push(param(error, "additionalProperty"))
  const print = Object.hasOwn(MESSAGES, error.keyword) ? MESSAGES[error.keyword] : undefined
  return new FunctionOptionsError(print === undefined ? error.message : print(fn, error), path)
}
