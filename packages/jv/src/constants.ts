// Numeric codes shared by the compiler and the interpreter: vocabularies, JSON type bits, node kinds, scopes.

/** Ajv's vocabularies: ajv-draft-04, Ajv (draft-07, also used for draft-06), Ajv2019, Ajv2020. */
export const VOCAB_4 = 4
export const VOCAB_7 = 7
export const VOCAB_2019 = 2019
export const VOCAB_2020 = 2020
export type Vocab = typeof VOCAB_4 | typeof VOCAB_7 | typeof VOCAB_2019 | typeof VOCAB_2020

export const T_NULL = 1
export const T_BOOLEAN = 2
export const T_OBJECT = 4
export const T_ARRAY = 8
export const T_NUMBER = 16
export const T_INTEGER = 32
export const T_STRING = 64

export const TYPE_BITS: ReadonlyMap<string, number> = new Map([
  ["null", T_NULL],
  ["boolean", T_BOOLEAN],
  ["object", T_OBJECT],
  ["array", T_ARRAY],
  ["number", T_NUMBER],
  ["integer", T_INTEGER],
  ["string", T_STRING],
])

/** Node kinds: a schema with keywords, an always-valid schema, `false`, a `$ref` alias, an unresolvable `$ref`. */
export const K_NORMAL = 0
export const K_TRUE = 1
export const K_FALSE = 2
export const K_REF = 3
export const K_MISSING = 4

export const SCOPE_NONE = 0
export const SCOPE_REQUEST = 1
export const SCOPE_RESPONSE = 2

/** Keywords of Ajv's `RULES.all` common to every vocabulary (a schema without any of them is always valid). */
const BASE_KEYWORDS = [
  "$comment",
  "$ref",
  "maximum",
  "minimum",
  "exclusiveMaximum",
  "exclusiveMinimum",
  "multipleOf",
  "maxLength",
  "minLength",
  "pattern",
  "maxProperties",
  "minProperties",
  "required",
  "maxItems",
  "minItems",
  "uniqueItems",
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
  "propertyNames",
  "additionalProperties",
  "dependencies",
  "properties",
  "patternProperties",
  "items",
  "contains",
  "format",
  "formatMaximum",
  "formatMinimum",
  "formatExclusiveMaximum",
  "formatExclusiveMinimum",
]

const NEXT_KEYWORDS = [
  "$dynamicAnchor",
  "$dynamicRef",
  "$recursiveAnchor",
  "$recursiveRef",
  "dependentRequired",
  "dependentSchemas",
  "maxContains",
  "minContains",
  "unevaluatedProperties",
  "unevaluatedItems",
]

const KNOWN_4: ReadonlySet<string> = new Set([...BASE_KEYWORDS, "additionalItems"])
const KNOWN_7: ReadonlySet<string> = new Set([...BASE_KEYWORDS, "id", "additionalItems"])
const KNOWN_2019: ReadonlySet<string> = new Set([...BASE_KEYWORDS, "id", "additionalItems", ...NEXT_KEYWORDS])
const KNOWN_2020: ReadonlySet<string> = new Set([...BASE_KEYWORDS, "id", "prefixItems", ...NEXT_KEYWORDS])

/** The keywords of Ajv's `RULES.all` in a vocabulary. */
export const knownKeywords = (vocab: Vocab): ReadonlySet<string> => {
  if (vocab === VOCAB_4) return KNOWN_4
  if (vocab === VOCAB_7) return KNOWN_7
  return vocab === VOCAB_2019 ? KNOWN_2019 : KNOWN_2020
}

/** Keywords whose presence makes Ajv compile a referenced schema as its own function instead of inlining it. */
export const REF_KEYWORDS: ReadonlySet<string> = new Set([
  "$ref",
  "$recursiveRef",
  "$recursiveAnchor",
  "$dynamicRef",
  "$dynamicAnchor",
])
