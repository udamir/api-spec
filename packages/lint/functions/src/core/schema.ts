// Spectral's `schema` function on @fast-lint/validator: one validator per document inventory (Spectral's Ajv
// instances per inventory), better-ajv-errors messages, compile errors as messages. A schema the interpreter
// declines is validated after the Ajv fallback is loaded, so the function then returns a promise.

import type { FunctionContext, FunctionOutput, FunctionResult } from "@fast-lint/core"
import {
  issueResults,
  loadFallback,
  SchemaValidator,
  schemaResults as messages,
  type AjvError,
  type DialectName,
} from "@fast-lint/validator"
import { ANY_INPUT, checked, defineFunction, LAST_SEGMENT } from "../define/define.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

/** Options of the `schema` function. */
export interface SchemaOptions {
  readonly schema: object
  readonly dialect?: DialectName
  readonly allErrors?: boolean
  /** Called with Ajv's errors before they become results; may change them (Spectral's internal hook). */
  readonly prepareResults?: (errors: AjvError[]) => void
}

const validators = new WeakMap<object, SchemaValidator>()

/** The validator of a document inventory (Spectral keeps its Ajv instances per inventory). */
export const validatorOf = (inventory: object): SchemaValidator => {
  let validator = validators.get(inventory)
  if (validator === undefined) {
    validator = new SchemaValidator()
    validators.set(inventory, validator)
  }
  return validator
}

/** Results of one `schema` call, and whether the schema did not compile (Ajv threw). */
export interface SchemaRun {
  readonly results: FunctionResult[]
  readonly issue: boolean
}

const MUST_EXIST = '#{{print("property")}}must exist'

/** The body of Spectral's `schema` function, on the given Ajv instances. */
export const runSchema = (
  validator: SchemaValidator,
  value: unknown,
  options: SchemaOptions,
  context: FunctionContext,
): SchemaRun => {
  const path = context.path
  if (value === undefined) return { results: [{ path: [...path], message: MUST_EXIST }], issue: false }
  try {
    const outcome = validator.check(options.schema, value, options)
    if (outcome === null || outcome === "skip") return { results: [], issue: outcome === "skip" }
    if (!Array.isArray(outcome)) return { results: issueResults(outcome, path, context.rule.resolved), issue: true }
    options.prepareResults?.(outcome)
    return { results: messages(outcome, path, value), issue: false }
  } catch (error) {
    if (!(error instanceof Error)) throw new Error("Unexpected error", { cause: error })
    return { results: [{ message: error.message, path: [...path] }], issue: true }
  }
}

const run = (
  validator: SchemaValidator,
  value: unknown,
  options: SchemaOptions,
  context: FunctionContext,
): FunctionResult[] => runSchema(validator, value, options, context).results

/** The results of Spectral's `schema` function, with `validator` as the inventory's Ajv instances. */
export const validateWith = (
  validator: SchemaValidator,
  value: unknown,
  options: SchemaOptions,
  context: FunctionContext,
): FunctionResult[] | Promise<FunctionResult[]> => {
  if (value !== undefined && validator.needsFallback(options.schema, options))
    return loadFallback().then(() => run(validator, value, options, context))
  return run(validator, value, options, context)
}

/** Spectral's `schema` called by another function (options already valid). */
export const schemaResults = (
  value: unknown,
  options: SchemaOptions,
  context: FunctionContext,
): FunctionResult[] | Promise<FunctionResult[]> =>
  validateWith(validatorOf(context.documentInventory), value, options, context)

export const schema = defineFunction(
  {
    name: "schema",
    memoKey: LAST_SEGMENT,
    input: ANY_INPUT,
    options: checked<SchemaOptions>(OPTION_SCHEMAS.schema),
  },
  (input, options, context): FunctionOutput | Promise<FunctionOutput> => schemaResults(input, options, context),
)
