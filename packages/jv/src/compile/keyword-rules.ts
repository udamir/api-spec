// The keyword rules per vocabulary: the compile order (the untyped group, then number, string, array, object; each
// keyword once, at its first group) and the allowed types of each keyword's value (`schemaType`), checked when the
// keyword compiles.

import { itemAt } from "../core/base.ts"
import { VOCAB_2019, VOCAB_2020, VOCAB_4, VOCAB_7, type Vocab } from "../core/constants.ts"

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

/** The compile order of the keywords of a vocabulary. */
export const keywordOrder = (vocab: Vocab): readonly string[] => {
  if (vocab === VOCAB_4) return ORDER_4
  if (vocab === VOCAB_7) return ORDER_7
  return vocab === VOCAB_2019 ? ORDER_2019 : ORDER_2020
}

const indexOf = (order: readonly string[]): ReadonlyMap<string, number> =>
  new Map(order.map((keyword, i) => [keyword, i]))
const INDEX_4 = indexOf(ORDER_4)
const INDEX_7 = indexOf(ORDER_7)
const INDEX_2019 = indexOf(ORDER_2019)
const INDEX_2020 = indexOf(ORDER_2020)

/** The position of each keyword in the compile order of `vocab`. */
const keywordIndex = (vocab: Vocab): ReadonlyMap<string, number> => {
  if (vocab === VOCAB_4) return INDEX_4
  if (vocab === VOCAB_7) return INDEX_7
  return vocab === VOCAB_2019 ? INDEX_2019 : INDEX_2020
}

const byIndex = (a: number, b: number): number => a - b

/**
 * The keywords of `raw` in compile order (those whose value is not `undefined`). For an object with a plain
 * prototype, its enumerable keys are looked up in the order's index; any other object is probed keyword by keyword.
 */
export const presentKeywords = (vocab: Vocab, raw: object): readonly string[] => {
  const order = keywordOrder(vocab)
  const proto: unknown = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null)
    return order.filter((keyword) => Reflect.get(raw, keyword) !== undefined)
  const index = keywordIndex(vocab)
  const found: number[] = []
  for (const key in raw) {
    const i = index.get(key)
    if (i !== undefined && Reflect.get(raw, key) !== undefined) found.push(i)
  }
  if (found.length > 1) found.sort(byIndex)
  return found.map((i) => itemAt(order, i))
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

const OVERRIDES_4: ReadonlyMap<string, readonly string[]> = new Map([
  ["exclusiveMaximum", ["boolean"]],
  ["exclusiveMinimum", ["boolean"]],
])
const OVERRIDES_2020: ReadonlyMap<string, readonly string[]> = new Map([["items", OBJECT_OR_BOOLEAN]])
const NO_OVERRIDES: ReadonlyMap<string, readonly string[]> = new Map()

const ANY_TYPE: readonly string[] = []

const overridesOf = (vocab: Vocab): ReadonlyMap<string, readonly string[]> => {
  if (vocab === VOCAB_4) return OVERRIDES_4
  return vocab === VOCAB_2020 ? OVERRIDES_2020 : NO_OVERRIDES
}

/** The allowed types of a keyword's value in `vocab` (empty: any). */
export const schemaTypes = (vocab: Vocab, keyword: string): readonly string[] =>
  overridesOf(vocab).get(keyword) ?? SCHEMA_TYPES.get(keyword) ?? ANY_TYPE

const typeMatches = (value: unknown, type: string): boolean => {
  if (type === "array") return Array.isArray(value)
  if (type === "object") return typeof value === "object" && value !== null && !Array.isArray(value)
  return typeof value === type
}

/** Whether a keyword value has one of the allowed types (none: any); `additionalProperties` also allows `undefined`. */
export const validSchemaType = (value: unknown, types: readonly string[]): boolean =>
  types.length === 0 || types.some((type) => typeMatches(value, type))
