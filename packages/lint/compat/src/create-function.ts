// spectral-core `createRulesetFunction` for any JSON Schema (custom functions pass their own schemas): input checked
// against `input` (skipped, or reported with its errorMessage), options validated by `validator` on every call with
// the messages and paths of `RulesetFunctionValidationError`. Schemas are interpreted by `@fast-lint/validator` (Ajv
// draft 7 with allErrors, formats and ajv-errors, as spectral-core configures it); a schema that needs the validator's
// Ajv fallback (ajv-errors `errorMessage`) loads it before the module that created the function is used.

import {
  isObjectLike,
  printDotPath,
  type FunctionContext,
  type FunctionOutput,
  type RuleFunction,
} from "@fast-lint/core"
import { FunctionOptionsError, printValue } from "@fast-lint/functions"
import { loadFallback, SchemaValidator, type AjvError, type CheckResult } from "@fast-lint/validator"

const validator = new SchemaValidator()
const CHECK = { dialect: "draft7", allErrors: true } as const

/** Fallback loads started by functions created so far (`settled()` waits for them). */
const pending = new Set<Promise<unknown>>()

/** Resolves when every schema of the functions created so far can be checked synchronously. */
export const settled = async (): Promise<void> => {
  await Promise.all(pending)
}

const isErrors = (result: CheckResult): result is AjvError[] => Array.isArray(result)

const segments = (instancePath: string): string[] => (instancePath === "" ? [] : split(instancePath))

/** spectral-core's split of an instance path (the root gives one empty segment). */
const split = (instancePath: string): string[] => instancePath.slice(1).split("/")

const param = (error: AjvError, name: string): string => String(error.params[name])

const withProperty = (error: AjvError, property: string): string =>
  error.instancePath === "" ? property : printDotPath([...segments(error.instancePath), property])

const MESSAGES: Readonly<Record<string, (fn: string, error: AjvError) => string>> = {
  type: (fn, error) => {
    const type = error.params["type"]
    const values = Array.isArray(type) ? type.join(", ") : String(type)
    return `"${fn}" function and its "${printDotPath(split(error.instancePath))}" option accepts only the following types: ${values}`
  },
  required: (fn, error) =>
    `"${fn}" function is missing "${withProperty(error, param(error, "missingProperty"))}" option`,
  additionalProperties: (fn, error) =>
    `"${fn}" function does not support "${withProperty(error, param(error, "additionalProperty"))}" option`,
  enum: (fn, error) => {
    const allowed: unknown[] = []
    const values = allowed.concat(error.params["allowedValues"]).map(printValue).join(", ")
    return `"${fn}" function and its "${printDotPath(split(error.instancePath))}" option accepts only the following values: ${values}`
  },
}

/** spectral-core `RulesetFunctionValidationError`. */
const optionsError = (fn: string, error: AjvError): FunctionOptionsError => {
  const path = ["functionOptions", ...segments(error.instancePath)]
  if (error.keyword === "additionalProperties") path.push(param(error, "additionalProperty"))
  const print = Object.hasOwn(MESSAGES, error.keyword) ? MESSAGES[error.keyword] : undefined
  return new FunctionOptionsError(print === undefined ? error.message : print(fn, error), path)
}

/** Starts the Ajv fallback a schema needs; throws what Ajv's compile would throw. */
const prepare = (schema: unknown): void => {
  if (validator.needsFallback(schema, CHECK)) {
    const load = loadFallback()
    pending.add(load)
    return
  }
  const result = validator.check(schema, undefined, CHECK)
  if (result !== null && !isErrors(result) && result !== "skip") throw new Error(result.message)
}

/** lodash's `isObject`: objects and functions, which spectral-core remembers once valid. */
const isObjectValue = (value: unknown): value is object => isObjectLike(value) || typeof value === "function"

const noOptions =
  (fn: string) =>
  (options: unknown): void => {
    if (options !== null)
      throw new FunctionOptionsError(`"${fn}" function does not accept any options`, ["functionOptions"])
  }

const optionsValidator = (name: string, schema: unknown): ((options: unknown) => void) => {
  const fn = name === "" ? "<unknown>" : name
  if (schema === null) return noOptions(fn)
  const valid = new WeakSet<object>()
  return (options) => {
    if (isObjectValue(options) && valid.has(options)) return
    const result = validator.check(schema, options, CHECK)
    if (result === null) {
      if (isObjectValue(options)) valid.add(options)
      return
    }
    if (isErrors(result) && result.length > 0) throw new AggregateError(result.map((error) => optionsError(fn, error)))
    throw new FunctionOptionsError(`"functionOptions" of "${fn}" function must be valid`, ["functionOptions"])
  }
}

export interface RulesetFunctionSpec {
  /** JSON Schema of the input; `null`: any input. */
  readonly input: unknown
  /** Report invalid input with the schema's errorMessage instead of skipping it. */
  readonly errorOnInvalidInput?: boolean
  /** JSON Schema of the options; `null`: no options. */
  readonly options: unknown
}

export type RulesetFunctionImplementation = (
  input: unknown,
  options: unknown,
  context: FunctionContext,
) => FunctionOutput | Promise<FunctionOutput>

/** Invalid input reported with the schema's errorMessage (a schema that does not compile has none). */
const invalidInput = (result: CheckResult): FunctionOutput => {
  const message = isErrors(result) ? result.find((error) => error.keyword === "errorMessage")?.message : undefined
  return [{ message: message ?? "invalid input" }]
}

/** spectral-core `createRulesetFunction`. */
export const createRulesetFunction = (spec: RulesetFunctionSpec, fn: RulesetFunctionImplementation): RuleFunction => {
  const { input, options } = spec
  if (options !== null) prepare(options)
  if (input !== null) prepare(input)
  const assertOptions = optionsValidator(fn.name, options)
  const wrapped = (value: unknown, opts: unknown, context: FunctionContext): ReturnType<RuleFunction> => {
    const checked = input === null ? null : validator.check(input, value, CHECK)
    if (checked !== null) return spec.errorOnInvalidInput === true ? invalidInput(checked) : undefined
    assertOptions(opts)
    return fn(value, opts, context)
  }
  Object.defineProperty(wrapped, "name", { value: fn.name })
  Object.defineProperty(wrapped, "schemas", { enumerable: false, value: { input, options } })
  const ruleFunction: RuleFunction = wrapped
  ruleFunction.validator = assertOptions
  return ruleFunction
}
