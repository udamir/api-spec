// json-schema-traverse 1.0.0: visits the schema objects of a schema in its order. With `allKeys`, every member
// except the skipped keywords is visited too (Ajv's `getSchemaRefs` does so).

import { escapePointerToken, isObject, type JsonObject } from "@fast-lint/core"

const KEYWORDS = new Set([
  "additionalItems",
  "items",
  "contains",
  "additionalProperties",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
])
const ARRAY_KEYWORDS = new Set(["items", "allOf", "anyOf", "oneOf"])
const PROPS_KEYWORDS = new Set(["$defs", "definitions", "properties", "patternProperties", "dependencies"])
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

/** One visited schema: its pointer, its parent's pointer (`undefined` for the root) and the parent keyword. */
export interface Visit {
  readonly schema: JsonObject
  readonly pointer: string
  readonly parentPointer: string | undefined
  readonly parentKeyword: string | undefined
  readonly parent: JsonObject | undefined
  /** The property name (props keywords) or index (array keywords) under the parent keyword. */
  readonly key: string | number | undefined
}

type At = readonly [string, string | undefined, string | undefined, JsonObject | undefined, string | number | undefined]

type Callback = (visit: Visit) => void

interface Walk {
  readonly allKeys: boolean
  readonly callback: Callback
}

const visitMember = (walk: Walk, schema: JsonObject, pointer: string, key: string): void => {
  const value = schema[key]
  const at = `${pointer}/${key}`
  if (Array.isArray(value)) {
    if (ARRAY_KEYWORDS.has(key))
      value.forEach((item: unknown, i) => visit(walk, item, [`${at}/${i}`, pointer, key, schema, i]))
  } else if (PROPS_KEYWORDS.has(key)) {
    if (isObject(value))
      for (const prop in value)
        visit(walk, value[prop], [`${at}/${escapePointerToken(prop)}`, pointer, key, schema, prop])
  } else if (KEYWORDS.has(key) || (walk.allKeys && !SKIP_KEYWORDS.has(key))) {
    visit(walk, value, [at, pointer, key, schema, undefined])
  }
}

const visit = (walk: Walk, schema: unknown, at: At): void => {
  if (!isObject(schema)) return
  const [pointer, parentPointer, parentKeyword, parent, key] = at
  walk.callback({ schema, pointer, parentPointer, parentKeyword, parent, key })
  for (const member in schema) visitMember(walk, schema, pointer, member)
}

/** Calls `callback` for every schema object under `root`, parents first. */
export const traverse = (root: unknown, allKeys: boolean, callback: Callback): void => {
  visit({ allKeys, callback }, root, ["", undefined, undefined, undefined, undefined])
}
