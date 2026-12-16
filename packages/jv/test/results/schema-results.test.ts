import type { Segment } from "../../src/core/base.ts"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { plainResults, rewriteNullable, schemaResults } from "../../src/results/schema-results.ts"
import type { ValidationError, SchemaResult } from "../../src/core/types.ts"

const require = createRequire(import.meta.url)

type Validate = ((value: unknown) => boolean) & { errors?: ValidationError[] | null }
type AjvClass = new (options: object) => { compile: (schema: unknown) => Validate }
const AjvBase = (require("ajv") as { default: AjvClass }).default
const AjvDraft4 = require("ajv-draft-04") as AjvClass
const addFormats = require("ajv-formats") as (ajv: unknown) => void
const ajvErrors = require("ajv-errors") as (ajv: unknown) => void

interface Context {
  path: Segment[]
  documentInventory: object
  rule: object
  document?: { formats: Set<unknown> }
}
type RulesetFunction = (value: unknown, options: object, context: Context) => SchemaResult[] | undefined
const spectralSchema = (require("@stoplight/spectral-functions") as { schema: RulesetFunction }).schema
const oasSchema = (require("@stoplight/spectral-rulesets/dist/oas/functions/oasSchema") as { default: RulesetFunction })
  .default
const { oas3_0: oas30 } = require("@stoplight/spectral-formats") as { oas3_0: unknown }
const describeErrors = require("@stoplight/better-ajv-errors") as (
  schema: unknown,
  errors: readonly ValidationError[],
  options: { propertyPath: readonly Segment[]; targetValue: unknown },
) => { error: string; path: string; suggestion?: string }[]

/** Spectral's Ajv instances (spectral-functions src/schema/ajv.ts). */
const spectralAjv = (Ajv: AjvClass, allErrors: boolean) => {
  const ajv = new Ajv({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp: false,
  })
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  return ajv
}
const draft7 = spectralAjv(AjvBase, true)
const draft4 = spectralAjv(AjvDraft4, false)

const errorsOf = (ajv: ReturnType<typeof spectralAjv>, schema: unknown, value: unknown): ValidationError[] => {
  const validate = ajv.compile(schema)
  return validate(value) ? [] : (validate.errors ?? [])
}

/** Our results equal Spectral's `schema` function (draft 7, allErrors) and are `expected`. */
const expectSchemaResults = (schema: object, value: unknown, path: Segment[], expected: SchemaResult[]): void => {
  const ours = schemaResults(errorsOf(draft7, schema, value), path, value)
  const spectral = spectralSchema(value, { schema, allErrors: true }, { path, documentInventory: {}, rule: {} })
  expect(ours).toEqual(spectral)
  expect(ours).toEqual(expected)
}

/** oasSchema on an OpenAPI 3.0 document: draft 4, first error only, `rewriteNullable` as `prepareResults`. */
const expectNullable = (schema: object, value: unknown, expected: SchemaResult[]): void => {
  const errors = errorsOf(draft4, schema, value)
  rewriteNullable(schema, errors)
  const ours = schemaResults(errors, ["x"], value)
  const context = { path: ["x"], documentInventory: {}, rule: {}, document: { formats: new Set([oas30]) } }
  expect(ours).toEqual(oasSchema(value, { schema }, context))
  expect(ours).toEqual(expected)
}

describe("schemaResults", () => {
  it("returns no results without errors", () => {
    expect(schemaResults([], ["a"], 1)).toEqual([])
  })

  it("names array items by index and appends error paths to the target path", () => {
    const schema = { type: "array", items: { type: "string" }, minItems: 3 }
    expectSchemaResults(
      schema,
      [1],
      ["a", 0],
      [
        { message: '"0" property must not have fewer than 3 items', path: ["a", 0] },
        { message: "Item at index 0 must be string", path: ["a", 0, "0"] },
      ],
    )
    const objects = { type: "array", items: { type: "object", required: ["id"], additionalProperties: false } }
    expectSchemaResults(
      objects,
      [{ x: 1 }],
      ["list"],
      [
        { message: 'Item at index 0 must have required property "id"', path: ["list", "0"] },
        { message: 'Property "x" is not expected to be here', path: ["list", "0"] },
      ],
    )
  })

  it("joins suggestions and notes oneOf/anyOf levels where no schema matched", () => {
    const schema = {
      type: "object",
      properties: {
        size: { oneOf: [{ type: "string" }, { type: "integer" }] },
        both: { oneOf: [{ type: "number" }, { type: "integer" }] },
        any: { anyOf: [{ type: "string" }, { type: "boolean" }], type: "string" },
      },
    }
    expectSchemaResults(
      schema,
      { size: 1.5, both: 1, any: 2 },
      [],
      [
        { message: '"size" property type must be string', path: ["size"] },
        { message: '"size" property type must be integer', path: ["size"] },
        {
          message:
            '"size" property must match exactly one schema in oneOf. None of the schemas matched, see the other errors reported for this value',
          path: ["size"],
        },
        { message: '"both" property must match exactly one schema in oneOf', path: ["both"] },
        { message: '"any" property type must be string', path: ["any"] },
        { message: '"any" property type must be string', path: ["any"] },
        { message: '"any" property type must be boolean', path: ["any"] },
        {
          message:
            '"any" property must match a schema in anyOf. None of the schemas matched, see the other errors reported for this value',
          path: ["any"],
        },
      ],
    )
  })

  it("joins the suggestion of an enum error", () => {
    expectSchemaResults(
      { properties: { color: { enum: ["red", "green"] } } },
      { color: "gren" },
      ["tag"],
      [
        {
          message: '"color" property must be equal to one of the allowed values: "red", "green". Did you mean "green"?',
          path: ["tag", "color"],
        },
      ],
    )
  })

  it("keeps errorMessage texts of array items", () => {
    const schema = { type: "array", items: { type: "string", errorMessage: "items are strings" } }
    expectSchemaResults(schema, ["a", 2], [], [{ message: "items are strings", path: ["1"] }])
  })
})

describe("plainResults", () => {
  it("words better-ajv-errors results as asyncApiPayloadValidation does", () => {
    const schema = { type: "array", items: { enum: ["red", "green"] }, oneOf: [{ minItems: 3 }, { maxItems: 0 }] }
    const value = ["gren"]
    const errors = errorsOf(draft7, schema, value)
    const ours = plainResults(errors, ["payload"], value)
    const expected = describeErrors(schema, errors, { propertyPath: ["payload"], targetValue: value }).map(
      ({ suggestion, error, path }) => ({
        message: suggestion === undefined ? error : `${error}. ${suggestion}`,
        path: ["payload", ...(path === "" ? [] : path.replace(/^\//, "").split("/"))],
      }),
    )
    expect(ours).toEqual(expected)
    expect(ours).toEqual([
      { message: '"payload" property must not have fewer than 3 items', path: ["payload"] },
      { message: '"payload" property must not have more than 0 items', path: ["payload"] },
      { message: '"payload" property must match exactly one schema in oneOf', path: ["payload"] },
    ])
    const enumErrors = errorsOf(draft7, { enum: ["red", "green"] }, "gren")
    expect(plainResults(enumErrors, [], "gren")).toEqual([
      { message: 'String must be equal to one of the allowed values: "red", "green". Did you mean "green"?', path: [] },
    ])
  })
})

describe("rewriteNullable", () => {
  it("appends ,null to type errors of nullable schemas, as oasSchema does for OpenAPI 3.0", () => {
    expectNullable({ type: "string", nullable: true }, 1, [
      { message: '"x" property type must be string,null', path: ["x"] },
    ])
    expectNullable({ properties: { a: { type: "integer", nullable: true } } }, { a: "s" }, [
      { message: '"a" property type must be integer,null', path: ["x", "a"] },
    ])
    expectNullable({ properties: { a: { type: "integer", nullable: false } } }, { a: "s" }, [
      { message: '"a" property type must be integer', path: ["x", "a"] },
    ])
    expectNullable({ properties: { "a/b": { type: "integer", nullable: true } } }, { "a/b": "s" }, [
      { message: '"a~1b" property type must be integer,null', path: ["x", "a~1b"] },
    ])
    expectNullable({ type: "string", minLength: 2, nullable: true }, "a", [
      { message: '"x" property must not have fewer than 2 characters', path: ["x"] },
    ])
  })

  it("follows the schema path through plain objects only", () => {
    expectNullable(
      { items: [{ type: "string", nullable: true }] },
      [1],
      [{ message: "Item at index 0 must be string", path: ["x", "0"] }],
    )
    const errors: ValidationError[] = [
      { keyword: "type", instancePath: "", schemaPath: "#/a/b/type", params: {}, message: "must be string" },
    ]
    rewriteNullable({ a: "text" }, errors)
    rewriteNullable(null, errors)
    expect(errors[0]?.message).toBe("must be string")
  })
})
