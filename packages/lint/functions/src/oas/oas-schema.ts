// spectral-rulesets' `oasSchema`: the `schema` function with the dialect of the OpenAPI version, OpenAPI 2.0's
// `x-nullable` and `,null` in type errors of nullable schemas (OpenAPI 2.0 and 3.0).

import { isObject, isPlainObject, type FunctionContext, type FunctionResult } from "@fast-lint/core"
import { oas2, oas3_0, oas3_1, oas3_2 } from "@fast-lint/model"
import { extractDraftVersion, rewriteNullable, type AjvError, type DialectName } from "@fast-lint/validator"
import { OPTION_SCHEMAS } from "../core/option-schemas.ts"
import { runSchema, validatorOf, type SchemaOptions } from "../core/schema.ts"
import { ANY_INPUT, checked, defineFunction, invalidOptions, LAST_SEGMENT } from "../define/define.ts"
import { nullableFromExtension } from "./traverse.ts"

/** How oasSchema validates for the document's formats. */
export interface OasPlan {
  readonly dialect: DialectName
  /** oasSchema's `rewriteNullable` (OpenAPI 2.0 and 3.0). */
  readonly nullable: boolean
  /** The OpenAPI 2.0 copy with `x-nullable` rewritten. */
  readonly oas2: boolean
}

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

/** Spectral's `JSON.parse(JSON.stringify(value))`. */
export const jsonCopy = (value: unknown): unknown => {
  const copy: unknown = JSON.parse(JSON.stringify(value))
  return copy
}

/** OpenAPI 2.0 copies by source schema; dropped after a compile issue, which Spectral reports on every copy. */
const copies = new WeakMap<object, object>()

const oas2Copy = (schema: object): object => {
  let copy = copies.get(schema)
  if (copy === undefined) {
    const json = jsonCopy(schema)
    if (!isObject(json)) throw invalidOptions("schema", OPTION_SCHEMAS.schema, { schema: json })
    copy = json
    nullableFromExtension(copy)
    copies.set(schema, copy)
  }
  return copy
}

const schemaOptions = (schema: object, plan: OasPlan): SchemaOptions =>
  plan.nullable
    ? { schema, dialect: plan.dialect, prepareResults: (errors: AjvError[]) => rewriteNullable(schema, errors) }
    : { schema, dialect: plan.dialect }

/** oasSchema's results for one value (`schema` must be an object: Spectral's option validation throws otherwise). */
export const oasSchemaResults = (value: unknown, schema: unknown, context: FunctionContext): FunctionResult[] => {
  const plan = planOf(context)
  if (schema === undefined && plan.oas2) throw new SyntaxError('"undefined" is not valid JSON')
  if (!isObject(schema)) throw invalidOptions("schema", OPTION_SCHEMAS.schema, { schema })
  const target = plan.oas2 ? oas2Copy(schema) : schema
  const options = schemaOptions(target, plan)
  const validator = validatorOf(context.documentInventory)
  const run = (): FunctionResult[] => {
    const outcome = runSchema(validator, value, options, context)
    if (outcome.issue) copies.delete(schema)
    return outcome.results
  }
  return run()
}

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
