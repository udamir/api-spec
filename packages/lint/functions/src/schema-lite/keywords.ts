// Type checks and keyword predicates shared by the error-collecting and the boolean validator, with Ajv 8 semantics
// under Spectral's options (`strict: true`, so numbers must be finite; regular expressions with the `u` flag).

import { escapePointerToken, isObject, isObjectLike, itemAt } from "@fast-lint/core"
import { equal } from "@fast-lint/validator"
import type { LiteNode, LiteSchema } from "./types.ts"

const TYPE_CHECKS: ReadonlyMap<string, (data: unknown) => boolean> = new Map([
  ["object", isObject],
  ["array", (data: unknown) => Array.isArray(data)],
  ["string", (data: unknown) => typeof data === "string"],
  ["number", (data: unknown) => typeof data === "number" && Number.isFinite(data)],
  ["integer", (data: unknown) => typeof data === "number" && Number.isInteger(data)],
  ["boolean", (data: unknown) => typeof data === "boolean"],
  ["null", (data: unknown) => data === null],
])

/** True when `data` is of the JSON Schema type `type` (Ajv's `checkDataType`). */
export const isType = (type: string, data: unknown): boolean => TYPE_CHECKS.get(type)?.(data) === true

/** The `type` keyword as a list. */
export const typesOf = (schema: LiteSchema): readonly string[] => {
  const type = schema.type
  if (type === undefined) return []
  return typeof type === "string" ? [type] : type
}

/** Ajv's type-specific keyword groups, in the order Ajv evaluates them. */
export const GROUPS: readonly { readonly type: string; readonly keywords: readonly (keyof LiteSchema)[] }[] = [
  { type: "string", keywords: ["maxLength", "minLength", "format"] },
  { type: "array", keywords: ["minItems", "items"] },
  {
    type: "object",
    keywords: ["minProperties", "required", "additionalProperties", "properties", "patternProperties"],
  },
]

/** Ajv's `shouldUseGroup`: the schema has a keyword of the group. */
export const usesGroup = (schema: LiteSchema, type: string): boolean => {
  const group = GROUPS.find((g) => g.type === type)
  return group !== undefined && group.keywords.some((keyword) => schema[keyword] !== undefined)
}

/** Ajv reports the type error before every keyword unless the only type has keywords of its own. */
export const typeFirst = (schema: LiteSchema, types: readonly string[]): boolean =>
  types.length > 0 && !(types.length === 1 && usesGroup(schema, itemAt(types, 0)))

const KNOWN = [
  "type",
  "enum",
  "anyOf",
  "oneOf",
  "maxLength",
  "minLength",
  "format",
  "minItems",
  "items",
  "minProperties",
  "required",
  "additionalProperties",
  "properties",
  "patternProperties",
  "errorMessage",
] as const

/** Ajv's `alwaysValidSchema`: `true`, or an object without any keyword. */
export const alwaysValid = (node: LiteNode): boolean =>
  typeof node === "boolean" ? node : KNOWN.every((keyword) => node[keyword] === undefined)

/** Ajv's `enum`: strict equality for primitives, deep equality for objects. */
export const inEnum = (values: readonly unknown[], data: unknown): boolean =>
  values.some((value) => (isObjectLike(value) ? equal(data, value) : data === value))

/** Length in Unicode code points (Ajv's `ucs2length`). */
export const codePoints = (text: string): number => {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
    }
    count++
  }
  return count
}

const FORMATS: ReadonlyMap<string, RegExp> = new Map([
  ["json-pointer-uri-fragment", /^#(?:\/(?:[a-z0-9_\-.!$&'()*+,;:=@]|%[0-9a-f]{2}|~0|~1)*)*$/i],
])

/** False when `data` fails a known format (unknown formats pass, as Ajv's ignored ones do). */
export const formatValid = (format: string, data: string): boolean => FORMATS.get(format)?.test(data) !== false

const patterns = new Map<string, RegExp>()

/** The compiled `patternProperties` pattern (Ajv's `unicodeRegExp`). */
export const patternOf = (source: string): RegExp => {
  let regex = patterns.get(source)
  if (regex === undefined) {
    regex = new RegExp(source, "u")
    patterns.set(source, regex)
  }
  return regex
}

/** Keys of `data` that `additionalProperties` treats as additional. */
export const isAdditional = (schema: LiteSchema, key: string): boolean => {
  const props = schema.properties
  if (props !== undefined && Object.keys(props).includes(key)) return false
  const pats = schema.patternProperties
  return pats === undefined || !Object.keys(pats).some((pattern) => patternOf(pattern).test(key))
}

/** Member of the validated data as Ajv reads it (`data[key]`, inherited members included). */
export const member = (data: object, key: string | number): unknown => {
  const value: unknown = Reflect.get(data, key)
  return value
}

/** An instance path step (JSON Pointer escaping). */
export const step = (path: string, key: string | number): string =>
  `${path}/${typeof key === "number" ? key : escapePointerToken(key)}`
