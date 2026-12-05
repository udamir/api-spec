// Redocly's `schema` assertion (Redocly CLI 2.87.0 `rules/common/assertions/asserts.ts`, `rules/ajv.ts`, MIT): the
// value validated with JSON Schema 2020-12 and all errors, as Redocly's Ajv fork does with
// `allowAdditionalProperties: false` (an object schema that declares `properties` or `patternProperties` rejects
// unknown members unless it says otherwise; not an `allOf` branch, nothing below `anyOf`, `oneOf` or `not`), each
// error in Redocly's wording at the failing member; a `$ref` value is located in the referenced place.

import { isPlainObject as isJsonObject } from "@fast-lint/core"
import { SchemaValidator } from "@fast-lint/validator"
import { redoclyProblem } from "../../native/schema/examples/redocly-errors.ts"
import { Location } from "./location.ts"
import type { AssertionFn, AssertionFnContext } from "./types.ts"

let validator: SchemaValidator | undefined
const prepared = new WeakMap<object, unknown>()

/** Members whose value is a schema, a list of schemas or a map of schemas. */
const ONE = new Set([
  "items",
  "additionalProperties",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
  "unevaluatedItems",
  "unevaluatedProperties",
  "additionalItems",
  "contentSchema",
])
const LIST = new Set(["allOf", "anyOf", "oneOf", "prefixItems"])
const MAP = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"])
const COMPOSITE = new Set(["anyOf", "oneOf", "not"])

interface Place {
  /** Below `anyOf`, `oneOf` or `not`: nothing is closed. */
  readonly composite: boolean
  /** A branch of `allOf`. */
  readonly branch: boolean
}

const closeMember = (key: string, value: unknown, place: Place): unknown => {
  const composite = place.composite || COMPOSITE.has(key)
  if (ONE.has(key)) return close(value, { composite, branch: false })
  if (LIST.has(key) && Array.isArray(value))
    return value.map((item: unknown) => close(item, { composite, branch: key === "allOf" }))
  if (MAP.has(key) && isJsonObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, close(item, { composite, branch: false })]),
    )
  return value
}

/** A copy of the schema with Redocly's closed objects. */
const close = (schema: unknown, place: Place): unknown => {
  if (!isJsonObject(schema)) return schema
  const copy: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) copy[key] = closeMember(key, value, place)
  const declares = schema["properties"] !== undefined || schema["patternProperties"] !== undefined
  if (declares && !place.composite && !place.branch && !Object.hasOwn(schema, "unevaluatedProperties"))
    copy["unevaluatedProperties"] = false
  return copy
}

const closedSchema = (schema: object): unknown => {
  if (!prepared.has(schema)) prepared.set(schema, close(schema, { composite: false, branch: false }))
  return prepared.get(schema)
}

const isRef = (value: unknown): boolean => isJsonObject(value) && typeof value["$ref"] === "string"

/** Where a value is: the referenced place when it is written as a `$ref`. */
const placeOf = ({ baseLocation, rawValue, resolve }: AssertionFnContext): Location =>
  (isRef(rawValue) ? resolve?.(rawValue)?.location : undefined) ?? baseLocation

export const schemaAssert: AssertionFn = (value, schema, ctx) => {
  if (value === undefined) return []
  if (typeof schema === "boolean")
    return schema ? [] : [{ message: "boolean schema is false", location: ctx.baseLocation }]
  const valueLocation = placeOf(ctx)
  validator ??= new SchemaValidator({ unicodeRegExp: true })
  const target = typeof schema === "object" && schema !== null ? closedSchema(schema) : schema
  const outcome = validator.check(target, value, { dialect: "draft2020-12", allErrors: true })
  if (outcome === null || outcome === "skip") return []
  if (!Array.isArray(outcome)) throw new Error(`the 'schema' assertion has an invalid schema: ${outcome.message}`)
  return outcome.map((error) => {
    const problem = redoclyProblem(error)
    const location = problem.path.length === 0 ? valueLocation : valueLocation.child(problem.path)
    return { message: problem.message, location: problem.onKey ? location.key() : copyOf(location) }
  })
}

/** A location of its own (results never share one object). */
const copyOf = (location: Location): Location => new Location(location.source, location.pointer)
