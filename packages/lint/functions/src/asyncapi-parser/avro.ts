// @asyncapi/avro-schema-parser 3.x `avroToJsonSchema` (asyncapi/parser-js `packages/avro-schema-parser/src/index.ts`,
// Apache-2.0, Copyright 2016-2025 AsyncAPI Initiative): an Avro schema as the JSON Schema parser-js validates message
// examples against. Synchronous; JavaScript's errors on malformed input (`null` read, fields not iterable) are kept.

import { getProp, isObjectLike, setOwn } from "@api-spec/lint-core"

type Schema = Record<string, unknown>

/** Fully qualified record names → the converted schema (the top record stores its property map, see `recordOf`). */
type Cache = Record<string, unknown>

const BYTES_PATTERN = "^[\u0000-ÿ]*$"
const INT_MIN = Math.pow(-2, 31)
const INT_MAX = Math.pow(2, 31) - 1
const LONG_MIN = Math.pow(-2, 63)
const LONG_MAX = Math.pow(2, 63) - 1

const TYPES: Readonly<Record<string, string>> = {
  null: "null",
  boolean: "boolean",
  int: "integer",
  long: "integer",
  float: "number",
  double: "number",
  bytes: "string",
  string: "string",
  fixed: "string",
  map: "object",
  array: "array",
  enum: "string",
  record: "object",
  uuid: "string",
}

/** `value[key]` as JavaScript reads it from JSON data: a TypeError on `null` and `undefined`. */
export const read = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined)
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`)
  return isObjectLike(value) ? getProp(value, key) : undefined
}

/** JavaScript's string conversion of a JSON value (`String`, template literals). */
export const text = (value: unknown): string => {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value))
    return value.map((item: unknown) => (item === null || item === undefined ? "" : text(item))).join(",")
  if (value === null) return "null"
  return value === undefined ? "undefined" : "[object Object]"
}

/** A schema object being built (never an array). */
const isSchema = (value: unknown): value is Schema => isObjectLike(value) && !Array.isArray(value)

/** `schema[key] = value`; an undefined value is a missing keyword for the validator, so it is not set. */
const set = (schema: Schema, key: string, value: unknown): void => {
  if (value !== undefined) setOwn<unknown>(schema, key, value)
}

const cached = (cache: Cache, key: unknown): unknown =>
  typeof key === "string" && Object.hasOwn(cache, key) ? cache[key] : undefined

const typeOf = (definition: unknown): unknown => read(definition, "type") || definition

const fullyQualifiedName = (definition: unknown): string | undefined => {
  const name = read(definition, "name")
  if (!name) return undefined
  const namespace = read(definition, "namespace")
  return namespace ? `${text(namespace)}.${text(name)}` : text(name)
}

const cacheRecord = (cache: Cache, key: string | undefined, value: unknown): void => {
  if (key !== undefined) setOwn<unknown>(cache, key, value)
}

const commonAttributes = (definition: unknown, schema: Schema, cache: Cache): void => {
  const doc = read(definition, "doc")
  if (doc) set(schema, "description", doc)
  set(schema, "default", read(definition, "default"))
  const name = fullyQualifiedName(definition)
  if (name !== undefined && cached(cache, name)) set(schema, "x-parser-schema-id", name)
}

/** A field is required unless it is a union with `null` or has a default. */
const requiredAttribute = (field: unknown, parent: Schema, hasDefault: boolean): void => {
  const type = read(field, "type")
  if ((Array.isArray(type) && type.includes("null")) || hasDefault) return
  const required = Array.isArray(parent["required"]) ? (parent["required"] as unknown[]) : []
  required.push(read(field, "name"))
  parent["required"] = required
}

/** For a union: its first non-null type and the first `oneOf` branch. */
const nonNullable = (type: unknown, schema: Schema): { type: unknown; schema: Schema } => {
  if (!Array.isArray(type) || type.length === 0) return { type, schema }
  const picked: unknown = type[type.length > 1 && type[0] === "null" ? 1 : 0]
  const oneOf = schema["oneOf"]
  const first: unknown = Array.isArray(oneOf) ? oneOf[0] : undefined
  return { type: picked, schema: isSchema(first) ? first : schema }
}

const exampleAttribute = (type: unknown, example: unknown, schema: Schema): void => {
  if (example === undefined || schema["examples"] || Array.isArray(type)) return
  if (type === "boolean") schema["examples"] = [example === "true"]
  else if (type === "int") schema["examples"] = [Number.parseInt(text(example), 10)]
  else schema["examples"] = [example]
}

const NUMERIC = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]

const coherent = (name: string, value: unknown): boolean => {
  if (name === "minLength" || name === "maxLength") return Number(value) > -1
  return name !== "multipleOf" || Number(value) > 0
}

const ADDITIONAL: Readonly<Record<string, readonly string[]>> = {
  int: NUMERIC,
  long: NUMERIC,
  float: NUMERIC,
  double: NUMERIC,
  string: ["pattern", "minLength", "maxLength"],
  array: ["minItems", "maxItems", "uniqueItems"],
}

const additionalAttributes = (typeInput: unknown, definition: unknown, schemaInput: Schema): void => {
  const { type, schema } = nonNullable(typeInput, schemaInput)
  exampleAttribute(type, read(definition, "example"), schema)
  if (type === "string") {
    const logicalType = read(definition, "logicalType")
    if (logicalType) schema["format"] = logicalType
  }
  const names = typeof type === "string" && Object.hasOwn(ADDITIONAL, type) ? ADDITIONAL[type] : undefined
  for (const name of names ?? []) {
    const value = read(definition, name)
    if (value !== undefined && coherent(name, value)) schema[name] = value
  }
}

type Keywords = (definition: unknown, schema: Schema, cache: Cache) => Schema

const fixed: Keywords = (definition, schema) => {
  set(schema, "pattern", BYTES_PATTERN)
  set(schema, "minLength", read(definition, "size"))
  set(schema, "maxLength", read(definition, "size"))
  return schema
}

const enumeration: Keywords = (definition, schema) => {
  set(schema, "enum", read(definition, "symbols"))
  return schema
}

/** The keywords of each non-union type. */
const KEYWORDS: Readonly<Record<string, Keywords>> = {
  int: (_definition, schema) => Object.assign(schema, { minimum: INT_MIN, maximum: INT_MAX }),
  long: (_definition, schema) => Object.assign(schema, { minimum: LONG_MIN, maximum: LONG_MAX }),
  bytes: (_definition, schema) => Object.assign(schema, { pattern: BYTES_PATTERN }),
  fixed,
  map: (definition, schema) =>
    Object.assign(schema, { additionalProperties: convert(read(definition, "values"), false, {}) }),
  array: (definition, schema) => Object.assign(schema, { items: convert(read(definition, "items"), false, {}) }),
  enum: enumeration,
  float: (_definition, schema) => Object.assign(schema, { format: "float" }),
  double: (_definition, schema) => Object.assign(schema, { format: "double" }),
  record: (definition, schema, cache) => recordOf(definition, schema, cache),
}

/** Another type: a reference to a record converted before (by its full name), else no keywords. */
const named: Keywords = (definition, schema, cache) => {
  const found = cached(cache, fullyQualifiedName(definition))
  return isSchema(found) ? found : schema
}

const typeKeywords = (type: unknown, definition: unknown, schema: Schema, cache: Cache): Schema => {
  const keywords = typeof type === "string" && Object.hasOwn(KEYWORDS, type) ? KEYWORDS[type] : undefined
  return (keywords ?? named)(definition, schema, cache)
}

const recordOf = (definition: unknown, schema: Schema, cache: Cache): Schema => {
  const properties = recordProperties(definition, schema, cache)
  // parser-js caches the record's property map, a Map: as a schema it has no keywords and accepts any value.
  cacheRecord(cache, fullyQualifiedName(definition), {})
  set(schema, "properties", Object.fromEntries(properties))
  return schema
}

/** The fields `for...of` iterates (JSON data has two iterables: arrays and strings). */
const fieldsOf = (definition: unknown): Iterable<unknown> => {
  const fields = read(definition, "fields")
  if (typeof fields === "string" || Array.isArray(fields)) return fields
  throw new TypeError("avroDefinition.fields is not iterable")
}

/** The properties of a record's fields (sub-records are cached by name for later references). */
const recordProperties = (definition: unknown, schema: Schema, cache: Cache): Map<unknown, unknown> => {
  const properties = new Map<unknown, unknown>()
  for (const field of fieldsOf(definition)) {
    const type = read(field, "type")
    const known = cached(cache, type)
    if (known) {
      properties.set(read(field, "name"), known)
      requiredAttribute(field, schema, getProp(known, "default") !== undefined)
      continue
    }
    const converted = convert(type, false, cache)
    requiredAttribute(field, schema, read(field, "default") !== undefined)
    commonAttributes(field, converted, cache)
    additionalAttributes(type, field, converted)
    properties.set(read(field, "name"), converted)
    cacheRecord(cache, fullyQualifiedName(type), converted)
  }
  return properties
}

/** A union as `oneOf`, its `null` branch last. */
const unionOf = (definitions: readonly unknown[], topLevel: boolean, cache: Cache): Schema => {
  const oneOf: unknown[] = []
  let nullSchema: Schema | null = null
  for (const definition of definitions) {
    const converted = convert(definition, topLevel, cache)
    if (typeOf(definition) === "null") nullSchema = converted
    else {
      oneOf.push(converted)
      cacheRecord(cache, fullyQualifiedName(definition), converted)
    }
  }
  if (nullSchema) oneOf.push(nullSchema)
  return { oneOf }
}

const convert = (definition: unknown, topLevel: boolean, cache: Cache): Schema => {
  if (Array.isArray(definition)) return unionOf(definition, topLevel, cache)
  const type = typeOf(definition)
  const initial: Schema = {}
  set(initial, "type", typeof type === "string" && Object.hasOwn(TYPES, type) ? TYPES[type] : undefined)
  const schema = typeKeywords(type, definition, initial, cache)
  commonAttributes(definition, schema, cache)
  additionalAttributes(type, definition, schema)
  return schema
}

/** The JSON Schema of an Avro schema (Avro 1.8.2 and 1.9.0 schema formats). */
export const avroToJsonSchema = (definition: unknown): Schema => convert(definition, true, {})

/** The schema formats of @asyncapi/avro-schema-parser. */
export const AVRO_FORMATS: ReadonlySet<string> = new Set(
  ["1.9.0", "1.8.2"].flatMap((version) =>
    ["avro", "avro+json", "avro+yaml"].map((type) => `application/vnd.apache.${type};version=${version}`),
  ),
)
