// spectral-rulesets' AsyncAPI functions on schemas: message examples against the message's payload and headers
// schemas (traits merged first), schema defaults and examples, and payload schemas against the AsyncAPI Schema
// Object definition.

import type { Format, FunctionResult, JsonPath, RuleFunction } from "../../../core/index.ts"
import { SchemaValidator } from "@api-spec/jv"
import {
  issueResults,
  messageExampleResults,
  plainResults,
  schemaExampleResults,
  type SchemaFragment,
} from "@api-spec/jv/internal"
import { ANY_INPUT, checked, defineFunction } from "../define/define.ts"
import { spectralHost } from "../oas/oas-schema.ts"
import { mergeTraits } from "./merge-traits.ts"
import { copyOfSchema, selectAsyncApiSchema, withoutMetaSchemas, type AsyncApiSpecs } from "./specs.ts"

export const asyncApi2MessageExamplesValidation = defineFunction(
  {
    name: "asyncApi2MessageExamplesValidation",
    input: checked<object>({ type: "object", properties: { name: { type: "string" }, summary: { type: "string" } } }),
    options: null,
  },
  (target, _options, context) => messageExampleResults(mergeTraits(target), context.path, spectralHost(context)),
)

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
  (target, { type }, context) => schemaExampleResults(target, type, context.path, spectralHost(context)),
)

/** Spectral's payload schema: the Schema Object definition of the version, with the other definitions. */
const payloadSchema = (specs: AsyncApiSpecs, version: string): object => {
  const definitions = copyOfSchema(specs, version)["definitions"]
  withoutMetaSchemas(definitions)
  return { $ref: `http://asyncapi.com/definitions/${version}/schema.json`, definitions }
}

/** The check of a payload at `path`: its results, or undefined when the formats name no AsyncAPI version. */
export type AsyncApiPayloadCheck = (
  target: unknown,
  formats: ReadonlySet<Format>,
  path: JsonPath,
) => FunctionResult[] | undefined

/** The body of Spectral's `asyncApiPayloadValidation` (the native port, stage T3, runs it on its resolved tree). */
export const createAsyncApiPayloadCheck = (specs: AsyncApiSpecs): AsyncApiPayloadCheck => {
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
  return (target, formats, path) => {
    const entry = validatorFor(formats)
    if (entry === undefined) return undefined
    const outcome = entry.validator.check(entry.schema, target, { allErrors: true })
    if (outcome === null || outcome === "skip") return []
    return Array.isArray(outcome) ? plainResults(outcome, path, target) : issueResults(outcome, path, false)
  }
}

/** Spectral's `asyncApiPayloadValidation` over `@asyncapi/specs`' `schemas` (a plain Ajv: Unicode patterns). */
export const createAsyncApiPayloadValidation = (specs: AsyncApiSpecs): RuleFunction => {
  const check = createAsyncApiPayloadCheck(specs)
  return defineFunction(
    { name: "asyncApiPayloadValidation", input: ANY_INPUT, options: null },
    (target, _options, context) => {
      const formats = context.document.formats
      return formats === null || formats === undefined ? undefined : check(target, formats, context.path)
    },
  )
}
