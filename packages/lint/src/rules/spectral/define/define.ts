// spectral-core's `createRulesetFunction`: input checked against a schema (silently skipped, or reported with the
// schema's errorMessage), options validated by `validator` on every call (valid option objects are remembered),
// option errors thrown as Spectral throws them.

import type { FunctionContext, FunctionOutput, JsonPath, RuleFunction } from "../../../core/index.ts"
import { liteErrors } from "../schema-lite/errors.ts"
import type { LiteSchema } from "../schema-lite/types.ts"
import { compileValid } from "../schema-lite/valid.ts"
import { FunctionOptionsError, optionsError } from "./options-error.ts"

/** A schema with the static type its valid values have. */
export interface Checked<T> {
  readonly schema: LiteSchema
  readonly is: (value: unknown) => value is T
}

/** Ties a type to a schema: values valid against the schema are values of `T`. */
export const checked = <T>(schema: LiteSchema): Checked<T> => {
  const valid = compileValid(schema)
  return { schema, is: (value: unknown): value is T => valid(value) }
}

export interface FunctionSpec<I, O> {
  /** Spectral's function name, used in option errors (`""` prints `<unknown>`). */
  readonly name: string
  /** `ANY_INPUT`: Spectral's `input: null`. */
  readonly input: Checked<I>
  /** Report invalid input with the schema's errorMessage instead of skipping it. */
  readonly errorOnInvalidInput?: boolean
  /** `null`: the function accepts no options (only `null`). */
  readonly options: Checked<O> | null
  /** `RuleFunction.memoKey`: declares the function memoizable (`PATH_INDEPENDENT` for input and options only). */
  readonly memoKey?: (path: JsonPath) => string
}

/**
 * The `memoKey` of a function whose results depend on its input and options only and whose result paths all start
 * with `context.path` (the engine then answers repeated calls on the same node object from its memo).
 */
export const PATH_INDEPENDENT = (): string => ""

/**
 * The `memoKey` of a function whose messages also name the last segment of `context.path` (better-ajv-errors' property
 * name, `schema`): calls under the same property name, or both at the root, give the same relative results.
 */
export const LAST_SEGMENT = (path: JsonPath): string => (path.length === 0 ? "" : `/${String(path.at(-1))}`)

export type Implementation<I, O> = (
  input: I,
  options: O,
  context: FunctionContext,
) => FunctionOutput | Promise<FunctionOutput>

/** Spectral's `input: null`: every value is an input. */
export const ANY_INPUT: Checked<unknown> = { schema: {}, is: (_value: unknown): _value is unknown => true }

type Assert<O> = (value: unknown) => asserts value is O

const isObjectOrFunction = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function"

/** Builds the options validator Spectral attaches to a ruleset function. */
const optionsValidator = <O>(name: string, options: Checked<O> | null): Assert<O> => {
  const fn = name === "" ? "<unknown>" : name
  const valid = new WeakSet<object>()
  if (options === null)
    return (value: unknown): asserts value is O => {
      if (value !== null)
        throw new FunctionOptionsError(`"${fn}" function does not accept any options`, ["functionOptions"])
    }
  return (value: unknown): asserts value is O => {
    if (isObjectOrFunction(value) && valid.has(value)) return
    if (!options.is(value)) throw invalidOptions(name, options.schema, value)
    if (isObjectOrFunction(value)) valid.add(value)
  }
}

const invalidInput = (schema: LiteSchema, value: unknown): FunctionOutput => [
  { message: liteErrors(schema, value).find((error) => error.keyword === "errorMessage")?.message ?? "invalid input" },
]

/** The error Spectral's validator throws for invalid options of the function named `name`. */
export const invalidOptions = (name: string, schema: LiteSchema, value: unknown): AggregateError =>
  new AggregateError(liteErrors(schema, value).map((error) => optionsError(name === "" ? "<unknown>" : name, error)))

/** A rule function with Spectral's `createRulesetFunction` behaviour around `implementation`. */
export const defineFunction = <I, O>(spec: FunctionSpec<I, O>, implementation: Implementation<I, O>): RuleFunction => {
  const assertOptions: Assert<O> = optionsValidator(spec.name, spec.options)
  const input = spec.input
  const run = (value: unknown, options: unknown, context: FunctionContext): ReturnType<RuleFunction> => {
    if (!input.is(value)) return spec.errorOnInvalidInput === true ? invalidInput(input.schema, value) : undefined
    assertOptions(options)
    return implementation(value, options, context)
  }
  Object.defineProperty(run, "name", { value: spec.name })
  const fn: RuleFunction = run
  fn.validator = (options: unknown): void => {
    assertOptions(options)
  }
  if (spec.memoKey !== undefined) fn.memoKey = spec.memoKey
  return fn
}
