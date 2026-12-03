// Ajv's keyword rules per vocabulary: the compile order (`RULES.rules`: the untyped group, then number, string,
// array, object; each keyword once, at its first group) and the allowed types of each keyword's value
// (`schemaType`), which Ajv checks when it compiles the keyword.

import { VOCAB_2019, VOCAB_2020, VOCAB_4, VOCAB_7, type Vocab } from "./constants.ts"

const DYNAMIC = ["$dynamicAnchor", "$dynamicRef", "$recursiveAnchor", "$recursiveRef"]
const ANY = [
  "$comment",
  "id",
  "$ref",
  "type",
  "nullable",
  "const",
  "enum",
  "not",
  "anyOf",
  "oneOf",
  "allOf",
  "if",
  "then",
  "else",
]
const NUMBER = ["maximum", "minimum", "exclusiveMaximum", "exclusiveMinimum", "multipleOf", "format"]
const STRING = [
  "maxLength",
  "minLength",
  "pattern",
  "formatMaximum",
  "formatMinimum",
  "formatExclusiveMaximum",
  "formatExclusiveMinimum",
]
const ARRAY_7 = ["maxItems", "minItems", "additionalItems", "items", "contains", "uniqueItems"]
const ARRAY_2019 = [...ARRAY_7, "maxContains", "minContains", "unevaluatedItems"]
const ARRAY_2020 = [
  "maxItems",
  "minItems",
  "prefixItems",
  "items",
  "contains",
  "uniqueItems",
  "maxContains",
  "minContains",
  "unevaluatedItems",
]
const OBJECT_7 = [
  "maxProperties",
  "minProperties",
  "required",
  "propertyNames",
  "additionalProperties",
  "dependencies",
  "properties",
  "patternProperties",
]
const OBJECT_2019 = [...OBJECT_7, "dependentRequired", "dependentSchemas", "unevaluatedProperties"]

const ORDER_4 = [...ANY.filter((k) => k !== "id"), ...NUMBER, ...STRING, ...ARRAY_7, ...OBJECT_7]
const ORDER_7 = [...ANY, ...NUMBER, ...STRING, ...ARRAY_7, ...OBJECT_7]
const ORDER_2019 = [...DYNAMIC, ...ANY, ...NUMBER, ...STRING, ...ARRAY_2019, ...OBJECT_2019]
const ORDER_2020 = [...DYNAMIC, ...ANY, ...NUMBER, ...STRING, ...ARRAY_2020, ...OBJECT_2019]

/** Ajv's compile order of the keywords of a vocabulary. */
export const keywordOrder = (vocab: Vocab): readonly string[] => {
  if (vocab === VOCAB_4) return ORDER_4
  if (vocab === VOCAB_7) return ORDER_7
  return vocab === VOCAB_2019 ? ORDER_2019 : ORDER_2020
}

const OBJECT_OR_BOOLEAN = ["object", "boolean"]
const SCHEMA_TYPES: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ["$dynamicAnchor", ["string"]],
  ["$dynamicRef", ["string"]],
  ["$recursiveAnchor", ["boolean"]],
  ["$recursiveRef", ["string"]],
  ["$ref", ["string"]],
  ["maximum", ["number"]],
  ["minimum", ["number"]],
  ["exclusiveMaximum", ["number"]],
  ["exclusiveMinimum", ["number"]],
  ["multipleOf", ["number"]],
  ["maxLength", ["number"]],
  ["minLength", ["number"]],
  ["pattern", ["string"]],
  ["maxProperties", ["number"]],
  ["minProperties", ["number"]],
  ["required", ["array"]],
  ["maxItems", ["number"]],
  ["minItems", ["number"]],
  ["uniqueItems", ["boolean"]],
  ["type", ["string", "array"]],
  ["nullable", ["boolean"]],
  ["enum", ["array"]],
  ["not", OBJECT_OR_BOOLEAN],
  ["anyOf", ["array"]],
  ["oneOf", ["array"]],
  ["allOf", ["array"]],
  ["if", OBJECT_OR_BOOLEAN],
  ["then", OBJECT_OR_BOOLEAN],
  ["else", OBJECT_OR_BOOLEAN],
  ["propertyNames", OBJECT_OR_BOOLEAN],
  ["additionalProperties", ["boolean", "object"]],
  ["dependencies", ["object"]],
  ["properties", ["object"]],
  ["patternProperties", ["object"]],
  ["prefixItems", ["array"]],
  ["additionalItems", ["boolean", "object"]],
  ["items", ["object", "array", "boolean"]],
  ["contains", OBJECT_OR_BOOLEAN],
  ["format", ["string"]],
  ["dependentRequired", ["object"]],
  ["dependentSchemas", ["object"]],
  ["maxContains", ["number"]],
  ["minContains", ["number"]],
  ["unevaluatedProperties", ["boolean", "object"]],
  ["unevaluatedItems", ["boolean", "object"]],
  ["formatMaximum", ["string"]],
  ["formatMinimum", ["string"]],
  ["formatExclusiveMaximum", ["string"]],
  ["formatExclusiveMinimum", ["string"]],
])

const OVERRIDES: ReadonlyMap<string, readonly string[]> = new Map([
  [`${VOCAB_4}:exclusiveMaximum`, ["boolean"]],
  [`${VOCAB_4}:exclusiveMinimum`, ["boolean"]],
  [`${VOCAB_2020}:items`, OBJECT_OR_BOOLEAN],
])

const ANY_TYPE: readonly string[] = []

/** The allowed types of a keyword's value in `vocab` (empty: any). */
export const schemaTypes = (vocab: Vocab, keyword: string): readonly string[] =>
  OVERRIDES.get(`${vocab}:${keyword}`) ?? SCHEMA_TYPES.get(keyword) ?? ANY_TYPE

const typeMatches = (value: unknown, type: string): boolean => {
  if (type === "array") return Array.isArray(value)
  if (type === "object") return typeof value === "object" && value !== null && !Array.isArray(value)
  return typeof value === type
}

/** Ajv's `validSchemaType`; `additionalProperties` also allows `undefined`. */
export const validSchemaType = (value: unknown, types: readonly string[]): boolean =>
  types.length === 0 || types.some((type) => typeMatches(value, type))
