// spectral-rulesets' AsyncAPI functions on schemas: message examples against the message's payload and headers
// schemas (traits merged first), schema defaults and examples, and payload schemas against the AsyncAPI Schema
// Object definition.

import { isObject, type Format, type FunctionContext, type FunctionResult, type RuleFunction } from "@fast-lint/core"
import { issueResults, loadFallback, plainResults, SchemaValidator } from "@fast-lint/validator"
import { OPTION_SCHEMAS } from "../core/option-schemas.ts"
import { schemaResults } from "../core/schema.ts"
import { ANY_INPUT, checked, defineFunction, invalidOptions } from "../define/define.ts"
import { collect, type Results } from "../results.ts"
import { mergeTraits } from "./merge-traits.ts"
import { copyOfSchema, selectAsyncApiSchema, withoutMetaSchemas, type AsyncApiSpecs } from "./specs.ts"

const member = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined)
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`)
  const found: unknown = typeof value === "object" ? Reflect.get(value, key) : undefined
  return found
}

/** One `schema` call with `allErrors`, as Spectral makes it (options validated: the schema must be an object). */
const validate = (value: unknown, schema: unknown, context: FunctionContext): Results => {
  if (!isObject(schema)) throw invalidOptions("schema", OPTION_SCHEMAS.schema, { allErrors: true, schema })
  return schemaResults(value, { allErrors: true, schema }, context)
}

export const asyncApi2MessageExamplesValidation = defineFunction(
  {
    name: "asyncApi2MessageExamplesValidation",
    input: checked<object>({ type: "object", properties: { name: { type: "string" }, summary: { type: "string" } } }),
    options: null,
  },
  (target, _options, context) => {
    const message = mergeTraits(target)
    const examples: unknown = Reflect.get(message, "examples")
    if (!examples) return undefined
    if (!Array.isArray(examples)) return []
    const parts: Results[] = []
    examples.forEach((example: unknown, index) => {
      for (const field of ["payload", "headers"]) {
        const value = member(example, field)
        if (value === undefined) continue
        const schema: unknown = Reflect.get(message, field) ?? {}
        parts.push(validate(value, schema, { ...context, path: [...context.path, "examples", index, field] }))
      }
    })
    return collect(parts)
  },
)

interface SchemaFragment {
  readonly default?: unknown
  readonly examples?: readonly unknown[]
}

export const asyncApiSchemaValidation = defineFunction(
  {
    name: "asyncApiSchemaValidation",
    input: checked<SchemaFragment>({
      type: "object",
      properties: { default: {}, examples: { type: "array" } },
      errorMessage: '#{{print("property")}must be an object containing "default" or an "examples" array',
    }),
    errorOnInvalidInput: true,
    options: checked<{ readonly type: "default" | "examples" }>({
      type: "object",
      properties: { type: { enum: ["default", "examples"] } },
      additionalProperties: false,
      required: ["type"],
    }),
  },
  (target, { type }, context) => {
    const items =
      type === "default"
        ? [{ path: ["default"], value: target.default }]
        : (target.examples ?? []).map((value, i) => ({ path: ["examples", i], value }))
    const parts = items.map((item) => {
      const results = schemaResults(
        item.value,
        { schema: target, allErrors: true },
        { ...context, path: [...context.path, ...item.path] },
      )
      return typeof item.value === "string" ? [] : results
    })
    return collect(parts)
  },
)

/** Spectral's payload schema: the Schema Object definition of the version, with the other definitions. */
const payloadSchema = (specs: AsyncApiSpecs, version: string): object => {
  const definitions = copyOfSchema(specs, version)["definitions"]
  withoutMetaSchemas(definitions)
  return { $ref: `http://asyncapi.com/definitions/${version}/schema.json`, definitions }
}

/** Spectral's `asyncApiPayloadValidation` over `@asyncapi/specs`' `schemas` (a plain Ajv: Unicode patterns). */
export const createAsyncApiPayloadValidation = (specs: AsyncApiSpecs): RuleFunction => {
  const validators = new Map<string, { readonly validator: SchemaValidator; readonly schema: object }>()
  const validatorFor = (
    formats: ReadonlySet<Format>,
  ): { readonly validator: SchemaValidator; readonly schema: object } | undefined => {
    const selection = selectAsyncApiSchema(specs, formats)
    if (selection === undefined) return undefined
    let entry = validators.get(selection.version)
    if (entry === undefined) {
      const schema = payloadSchema(specs, selection.version)
      entry = {
        validator: new SchemaValidator({ unicodeRegExp: true, schemas: { [selection.version]: schema } }),
        schema,
      }
      validators.set(selection.version, entry)
    }
    return entry
  }
  return defineFunction(
    { name: "asyncApiPayloadValidation", input: ANY_INPUT, options: null },
    (target, _options, context) => {
      const formats = context.document.formats
      const entry = formats === null || formats === undefined ? undefined : validatorFor(formats)
      if (entry === undefined) return undefined
      const { validator, schema } = entry
      const run = (): FunctionResult[] => {
        const outcome = validator.check(schema, target, { allErrors: true })
        if (outcome === null || outcome === "skip") return []
        return Array.isArray(outcome)
          ? plainResults(outcome, context.path, target)
          : issueResults(outcome, context.path, false)
      }
      return validator.needsFallback(schema, { allErrors: true }) ? loadFallback().then(run) : run()
    },
  )
}
