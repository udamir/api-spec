// Whether two `oneOf` members can match the same value, and why (Redocly CLI 2.87.0
// `no-illogical-composition-keywords`, MIT): enums and consts, types, nullability, a discriminator that cannot read
// its property, and shared properties without exclusive constraints. Pairs with a keyword the comparison does not
// understand are not judged.

import { isPlainObject, type JsonObject } from "@fast-lint/core"
import { equal } from "@fast-lint/validator"
import { resolveRef } from "./resolve.ts"

// Keywords that either the checks read or that constrain no value; any other keyword makes a pair unjudgeable.
const UNDERSTOOD: ReadonlySet<string> = new Set([
  "type",
  "format",
  "enum",
  "const",
  "nullable",
  "properties",
  "required",
  "additionalProperties",
  "discriminator",
  "$ref",
  "$id",
  "$schema",
  "$anchor",
  "$comment",
  "title",
  "description",
  "default",
  "example",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
  "externalDocs",
  "xml",
])

export const unsupported = (schema: JsonObject): boolean =>
  Object.keys(schema).some((keyword) => !UNDERSTOOD.has(keyword) && !keyword.startsWith("x-"))

const typeSet = (schema: JsonObject): Set<unknown> | undefined => {
  const declared = schema["type"]
  if (declared === undefined) return undefined
  const types = new Set<unknown>(Array.isArray(declared) ? declared : [declared])
  if (schema["nullable"] === true) types.add("null")
  return types
}

export const allowsNull = (schema: JsonObject): boolean =>
  schema["nullable"] === true || typeSet(schema)?.has("null") === true

const allowedValues = (schema: JsonObject): readonly unknown[] | undefined => {
  const values: unknown = schema["enum"]
  if (Array.isArray(values)) return values as readonly unknown[]
  // a truthy `enum` that is not a list allows nothing Redocly can list
  if (values) return []
  const constant = "const" in schema ? schema["const"] : undefined
  return constant === undefined ? undefined : [constant]
}

const allowsInteger = (schema: JsonObject): boolean => {
  const values = allowedValues(schema)
  return values === undefined || values.some((value) => typeof value === "number" && Number.isInteger(value))
}

const integerMeetsNumber = (left: JsonObject, right: JsonObject): boolean => {
  const leftTypes = typeSet(left)
  const rightTypes = typeSet(right)
  if (leftTypes?.has("integer") === true && rightTypes?.has("number") === true) return allowsInteger(right)
  if (leftTypes?.has("number") === true && rightTypes?.has("integer") === true) return allowsInteger(left)
  return false
}

export const sharedTypes = (left: JsonObject, right: JsonObject): unknown[] | undefined => {
  const leftTypes = typeSet(left)
  const rightTypes = typeSet(right)
  if (leftTypes === undefined || rightTypes === undefined) return undefined
  const shared = [...leftTypes].filter((type) => rightTypes.has(type))
  return shared.length === 0 && integerMeetsNumber(left, right) ? ["integer"] : shared
}

const exclusive = (left: JsonObject, right: JsonObject): boolean => {
  const leftValues = allowedValues(left)
  const rightValues = allowedValues(right)
  if (leftValues !== undefined && rightValues !== undefined)
    return !leftValues.some((value) => rightValues.some((other) => equal(value, other)))
  return sharedTypes(left, right)?.length === 0
}

export const quoteAll = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(", ")

const own = (map: unknown, name: string): unknown =>
  isPlainObject(map) && Object.hasOwn(map, name) ? map[name] : undefined

const requiredOf = (schema: JsonObject): Set<unknown> => {
  const required = schema["required"]
  return new Set<unknown>(Array.isArray(required) ? required : [])
}

const describeGap = (left: JsonObject, right: JsonObject, discriminator: JsonObject): string | null => {
  const name = discriminator["propertyName"]
  if (typeof name !== "string") return null
  if (requiredOf(left).has(name) && requiredOf(right).has(name)) return null
  if (own(left["properties"], name) === undefined || own(right["properties"], name) === undefined)
    return `Declare \`${name}\` in every schema and add it to \`required\`; the \`discriminator\` cannot read a property a value may omit.`
  return `Add \`${name}\` to \`required\` in every schema; the \`discriminator\` cannot read a property a value may omit.`
}

interface Side {
  readonly schema: JsonObject
  readonly properties: JsonObject
  readonly required: Set<unknown>
}

const forbidsRequired = (side: Side, required: Set<unknown>): boolean =>
  side.schema["additionalProperties"] === false &&
  [...required].some((name) => own(side.properties, String(name)) === undefined)

const requiresUnknown = (side: Side, other: Side): boolean =>
  [...side.required].some((name) => !own(other.properties, String(name)) && !other.required.has(name))

/** Shared properties: optional ones that tell the schemas apart, and ones that do not; null: required and exclusive. */
const classify = (root: unknown, left: Side, right: Side, names: readonly string[]) => {
  const optional: string[] = []
  const ambiguous: string[] = []
  for (const name of names) {
    const leftProperty = resolveRef(root, left.properties[name]).value
    const rightProperty = resolveRef(root, right.properties[name]).value
    if (!isPlainObject(leftProperty) || !isPlainObject(rightProperty)) continue
    if (unsupported(leftProperty) || unsupported(rightProperty)) continue
    if (!exclusive(leftProperty, rightProperty)) ambiguous.push(name)
    else if (left.required.has(name) && right.required.has(name)) return null
    else optional.push(name)
  }
  return { optional, ambiguous }
}

const propertyOverlap = (root: unknown, left: JsonObject, right: JsonObject): string | null => {
  const leftProperties = left["properties"]
  const rightProperties = right["properties"]
  if (!isPlainObject(leftProperties) || !isPlainObject(rightProperties)) return null
  const l: Side = { schema: left, properties: leftProperties, required: requiredOf(left) }
  const r: Side = { schema: right, properties: rightProperties, required: requiredOf(right) }
  if (forbidsRequired(l, r.required) || forbidsRequired(r, l.required)) return null
  if (requiresUnknown(l, r) && requiresUnknown(r, l)) return null
  const names = Object.keys(leftProperties).filter((name) => Boolean(own(rightProperties, name)))
  const shared = names.length === 0 ? null : classify(root, l, r, names)
  return shared === null ? null : sharedReason(shared)
}

const sharedReason = (shared: { readonly optional: string[]; readonly ambiguous: string[] }): string | null => {
  if (shared.optional.length > 0) {
    const also = shared.ambiguous.length > 0 ? ` Other shared properties: ${quoteAll(shared.ambiguous)}.` : ""
    return `Add ${quoteAll(shared.optional)} to \`required\` in every schema; an optional property cannot distinguish the schemas.${also}`
  }
  return shared.ambiguous.length > 0
    ? `Both schemas define ${quoteAll(shared.ambiguous)} without constraints that exclude each other. Add a discriminator, or constrain the shared properties to different values.`
    : null
}

export interface Overlap {
  readonly root: unknown
  readonly discriminator: JsonObject | undefined
  /** OpenAPI 3.2 lets a discriminator fall back to a default mapping: no gap is reported. */
  readonly reportGap: boolean
}

/** The values both members allow, when both list their values. */
const sharedValues = (left: JsonObject, right: JsonObject): string | undefined => {
  const leftValues = allowedValues(left)
  const rightValues = allowedValues(right)
  if (leftValues === undefined || rightValues === undefined) return undefined
  const shared = leftValues.filter((value) => rightValues.some((other) => equal(value, other)))
  return `Both schemas allow the values ${JSON.stringify(shared)}.`
}

/** Why two resolved members overlap; null when they exclude each other or cannot be judged. */
export const overlapReason = (left: JsonObject, right: JsonObject, overlap: Overlap): string | null => {
  if (unsupported(left) || unsupported(right) || exclusive(left, right)) return null
  if (allowsNull(left) && allowsNull(right)) return "Both schemas accept `null`."
  return sharedValues(left, right) ?? structuralReason(left, right, overlap)
}

/** Overlaps beyond values: the discriminator's gap, shared properties, shared types. */
const structuralReason = (left: JsonObject, right: JsonObject, { root, discriminator, reportGap }: Overlap) => {
  if (discriminator !== undefined) return reportGap ? describeGap(left, right, discriminator) : null
  const properties = propertyOverlap(root, left, right)
  if (properties !== null) return properties
  return Boolean(left["properties"]) || Boolean(right["properties"]) ? null : typesReason(left, right)
}

const typesReason = (left: JsonObject, right: JsonObject): string | null => {
  const types = sharedTypes(left, right)
  return types !== undefined && types.length > 0
    ? `Both schemas accept ${types.map((type) => `\`${String(type)}\``).join(", ")}.`
    : null
}
