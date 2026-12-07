// spectral-rulesets' `oasSchema`: the `schema` function with the dialect of the OpenAPI version, OpenAPI 2.0's
// `x-nullable` and `,null` in type errors of nullable schemas (OpenAPI 2.0 and 3.0).

import { isPlainObject, type FunctionContext, type FunctionResult } from "../../../core/index.ts"
import { oas2, oas3_0, oas3_1, oas3_2 } from "../../../model/index.ts"
import type { DialectName } from "@api-spec/jv"
import {
  extractDraftVersion,
  oasSchemaResults as oasSchemaKernel,
  type SpectralHost,
  type SpectralPlan,
} from "@api-spec/jv/internal"
import { OPTION_SCHEMAS } from "../core/option-schemas.ts"
import { validatorOf } from "../core/schema.ts"
import { ANY_INPUT, checked, defineFunction, invalidOptions, LAST_SEGMENT } from "../define/define.ts"

/** How oasSchema validates for the document's formats. */
export type OasPlan = SpectralPlan

const DIALECTS: ReadonlySet<string> = new Set(["draft4", "draft6", "draft7", "draft2019-09", "draft2020-12"])

const isDialect = (name: string | null): name is DialectName => name !== null && DIALECTS.has(name)

const declaredDialect = (data: unknown): DialectName => {
  const uri = isPlainObject(data) ? data["jsonSchemaDialect"] : undefined
  const name = typeof uri === "string" ? extractDraftVersion(uri) : null
  return isDialect(name) ? name : "draft2020-12"
}

/** oasSchema's choice of dialect and rewrites from `document.formats`. */
export const planOf = (context: FunctionContext): OasPlan => {
  const formats = context.document.formats
  if (formats === null || formats === undefined) return { dialect: "auto", nullable: false, oas2: false }
  if (formats.has(oas3_2) || formats.has(oas3_1))
    return { dialect: declaredDialect(context.document.data), nullable: false, oas2: false }
  if (formats.has(oas3_0)) return { dialect: "draft4", nullable: true, oas2: false }
  return { dialect: "draft4", nullable: formats.has(oas2), oas2: formats.has(oas2) }
}

/** The Spectral host of a function call: the inventory's Ajv instances, `rule.resolved`, Spectral's option errors. */
export const spectralHost = (context: FunctionContext): SpectralHost => ({
  validator: validatorOf(context.documentInventory),
  resolved: context.rule.resolved,
  invalidOptions: (fn, options) =>
    invalidOptions(fn, fn === "oasSchema" ? OAS_SCHEMA_OPTIONS.schema : OPTION_SCHEMAS.schema, options),
})

/** oasSchema's results for one value (`schema` must be an object: Spectral's option validation throws otherwise). */
export const oasSchemaResults = (value: unknown, schema: unknown, context: FunctionContext): FunctionResult[] =>
  oasSchemaKernel(value, schema, { plan: planOf(context), host: spectralHost(context), path: context.path })

/** oasSchema's option schema. */
export const OAS_SCHEMA_OPTIONS = checked<{ readonly schema?: object }>({
  type: "object",
  properties: { schema: { type: "object" } },
  additionalProperties: false,
})

/**
 * Memoizable as `schema` is (its results depend on the input, the options, the document's formats and the last path
 * segment): a schema shared by many places of the resolved tree is validated once (`duplicated-entry-in-enum` on a
 * 200,000-value `enum` referenced from 300 places: 301 validations, 9 of 12 s; now one).
 */
export const oasSchema = defineFunction(
  { name: "oasSchema", memoKey: LAST_SEGMENT, input: ANY_INPUT, options: OAS_SCHEMA_OPTIONS },
  (input, options, context) => oasSchemaResults(input, options.schema, context),
)
