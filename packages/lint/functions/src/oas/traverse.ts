// json-schema-traverse 1.0.0 and the schema rewrites of spectral-rulesets' oasExample (`cleanSchema`,
// `relaxRequired`) and oasSchema (OpenAPI 2.0 `x-nullable`), applied to JSON copies of schemas.

import { escapePointerToken, isObject } from "@aspec/lint-core"

const KEYWORDS = [
  "additionalItems",
  "items",
  "contains",
  "additionalProperties",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
]
const ARRAY_KEYWORDS = ["items", "allOf", "anyOf", "oneOf"]
const PROPS_KEYWORDS = ["$defs", "definitions", "properties", "patternProperties", "dependencies"]
const SKIP_KEYWORDS = new Set([
  "default",
  "enum",
  "const",
  "required",
  "maximum",
  "minimum",
  "exclusiveMaximum",
  "exclusiveMinimum",
  "multipleOf",
  "maxLength",
  "minLength",
  "pattern",
  "format",
  "maxItems",
  "minItems",
  "uniqueItems",
  "maxProperties",
  "minProperties",
])

/** json-schema-traverse tests keywords with `in` on plain objects, so `Object.prototype` members match too. */
const inherited = (key: string): boolean => key in Object.prototype

const isIn = (list: readonly string[], key: string): boolean => list.includes(key) || inherited(key)

/** One visited schema object, with json-schema-traverse's callback arguments. */
export interface Visit {
  readonly schema: object
  readonly pointer: string
  readonly parentPointer: string | undefined
  readonly parentKeyword: string | undefined
  readonly parent: object | undefined
  readonly key: string | number | undefined
}

type Callback = (visit: Visit) => void

interface Walk {
  readonly allKeys: boolean
  readonly callback: Callback
}

const member = (value: object, key: string): unknown => {
  const found: unknown = Reflect.get(value, key)
  return found
}

const children = (walk: Walk, schema: object, pointer: string, key: string): void => {
  const value = member(schema, key)
  const at = `${pointer}/${key}`
  if (Array.isArray(value)) {
    if (isIn(ARRAY_KEYWORDS, key))
      value.forEach((item: unknown, i) =>
        visit(walk, item, { pointer: `${at}/${i}`, from: pointer, key: [key, i], schema }),
      )
  } else if (isIn(PROPS_KEYWORDS, key)) {
    if (isObject(value))
      for (const prop of Object.keys(value))
        visit(walk, member(value, prop), {
          pointer: `${at}/${escapePointerToken(prop)}`,
          from: pointer,
          key: [key, prop],
          schema,
        })
  } else if (isIn(KEYWORDS, key) || (walk.allKeys && !SKIP_KEYWORDS.has(key))) {
    visit(walk, value, { pointer: at, from: pointer, key: [key, undefined], schema })
  }
}

interface Position {
  readonly pointer: string
  readonly from: string
  readonly key: readonly [string, string | number | undefined]
  readonly schema: object
}

const visit = (walk: Walk, value: unknown, at: Position): void => {
  if (!isObject(value)) return
  walk.callback({
    schema: value,
    pointer: at.pointer,
    parentPointer: at.from,
    parentKeyword: at.key[0],
    parent: at.schema,
    key: at.key[1],
  })
  for (const key of Object.keys(value)) children(walk, value, at.pointer, key)
}

/** Calls `callback` for every schema object (with `allKeys`, for every object member except skipped keywords). */
export const traverse = (schema: unknown, allKeys: boolean, callback: Callback): void => {
  if (!isObject(schema)) return
  const walk: Walk = { allKeys, callback }
  callback({
    schema,
    pointer: "",
    parentPointer: undefined,
    parentKeyword: undefined,
    parent: undefined,
    key: undefined,
  })
  for (const key of Object.keys(schema)) children(walk, schema, "", key)
}

const KNOWN_KEYWORDS: ReadonlySet<string> = new Set([...KEYWORDS, ...ARRAY_KEYWORDS, ...PROPS_KEYWORDS])

/** oasExample's `cleanSchema`: deletes `id` from objects that are not schemas (its `$id` branch deletes `id` too). */
export const cleanSchema = (schema: unknown): void => {
  traverse(schema, true, ({ schema: fragment, parentKeyword }) => {
    if (parentKeyword === undefined || KNOWN_KEYWORDS.has(parentKeyword)) return
    if ("id" in fragment || "$id" in fragment) Reflect.deleteProperty(fragment, "id")
  })
}

/** oasExample's `relaxRequired`: readOnly (request) or writeOnly (response) properties are not required. */
export const relaxRequired = (schema: unknown, readOnly: boolean, writeOnly: boolean): void => {
  if (!readOnly && !writeOnly) return
  const nots: string[] = []
  traverse(schema, false, ({ schema: fragment, pointer, parentPointer, parentKeyword, parent, key }) => {
    if (parentKeyword === "not") {
      nots.push(pointer)
      return
    }
    if (parentPointer !== undefined && nots.some((not) => parentPointer === not || parentPointer.startsWith(`${not}/`)))
      return
    const relaxed =
      (readOnly && member(fragment, "readOnly") === true) || (writeOnly && member(fragment, "writeOnly") === true)
    if (relaxed && parentKeyword === "properties" && parent !== undefined) dropRequired(parent, key)
  })
}

const dropRequired = (parent: object, name: string | number | undefined): void => {
  const required = member(parent, "required")
  if (!Array.isArray(required)) return
  const rest = required.filter((item: unknown) => item !== name)
  if (rest.length === 0) Reflect.deleteProperty(parent, "required")
  else Reflect.set(parent, "required", rest)
}

/** oasSchema's OpenAPI 2.0 rewrite: `x-nullable: true` becomes `nullable: true`. */
export const nullableFromExtension = (schema: unknown): void => {
  traverse(schema, false, ({ schema: fragment }) => {
    if (member(fragment, "x-nullable") !== true) return
    Reflect.set(fragment, "nullable", true)
    Reflect.deleteProperty(fragment, "x-nullable")
  })
}
