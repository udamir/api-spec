// Schema-object walk with the visit order and callback arguments of json-schema-traverse 1.0.0, the walk Ajv's
// `getSchemaRefs` runs to index `$id`s and anchors. Written from the JSON Schema keyword lists (draft 4 to 2020-12)
// and black-box tests against that package (test/traverse.differential.test.ts).

import { escapePointerToken, isObject, type JsonObject } from "./base.ts"

// What the walk reads in the value of a keyword, as bit flags.
/** An array value is a list of subschemas. */
const LIST = 1
/** An object value maps names to subschemas. */
const MAP = 2
/** An object value is one subschema. */
const ONE = 4
/** An object value is one subschema when every member is walked (`allKeys`). */
const ANY = 8

/**
 * The keywords of drafts 4 to 2020-12 the walk knows. A name not listed here holds a subschema only with `allKeys`;
 * one listed with no flags never does (its value is data, a number or names).
 */
const KEYWORDS: ReadonlyMap<string, number> = new Map([
  ["additionalItems", ONE],
  ["items", ONE | LIST],
  ["contains", ONE],
  ["additionalProperties", ONE],
  ["propertyNames", ONE],
  ["not", ONE],
  ["if", ONE],
  ["then", ONE],
  ["else", ONE],
  ["allOf", LIST | ANY],
  ["anyOf", LIST | ANY],
  ["oneOf", LIST | ANY],
  ["$defs", MAP],
  ["definitions", MAP],
  ["properties", MAP],
  ["patternProperties", MAP],
  ["dependencies", MAP],
  ["default", 0],
  ["enum", 0],
  ["const", 0],
  ["required", 0],
  ["maximum", 0],
  ["minimum", 0],
  ["exclusiveMaximum", 0],
  ["exclusiveMinimum", 0],
  ["multipleOf", 0],
  ["maxLength", 0],
  ["minLength", 0],
  ["pattern", 0],
  ["format", 0],
  ["maxItems", 0],
  ["minItems", 0],
  ["uniqueItems", 0],
  ["maxProperties", 0],
  ["minProperties", 0],
])

export interface Visit {
  readonly schema: JsonObject
  readonly pointer: string
  readonly parentPointer: string | undefined
  readonly parentKeyword: string | undefined
  readonly parent: JsonObject | undefined
  /** The property name (props keywords) or index (array keywords) under the parent keyword. */
  readonly key: string | number | undefined
}

type Callback = (visit: Visit) => void

interface Walk {
  readonly callback: Callback
  /** The flags under which an object value is one subschema. */
  readonly one: number
}

const visit = (walk: Walk, node: Visit): void => {
  walk.callback(node)
  const schema = node.schema
  for (const keyword in schema) member(walk, node, keyword, schema[keyword])
}

const member = (walk: Walk, node: Visit, keyword: string, value: unknown): void => {
  const flags = KEYWORDS.get(keyword) ?? ANY
  if (Array.isArray(value)) {
    if ((flags & LIST) !== 0) list(walk, node, keyword, value)
    return
  }
  if (!isObject(value)) return
  if ((flags & MAP) !== 0) map(walk, node, keyword, value)
  else if ((flags & walk.one) !== 0) {
    const pointer = `${node.pointer}/${keyword}`
    visit(walk, {
      schema: value,
      pointer,
      parentPointer: node.pointer,
      parentKeyword: keyword,
      parent: node.schema,
      key: undefined,
    })
  }
}

const list = (walk: Walk, node: Visit, keyword: string, items: readonly unknown[]): void => {
  const at = `${node.pointer}/${keyword}/`
  for (let key = 0; key < items.length; key++) {
    const item = items[key]
    if (isObject(item))
      visit(walk, {
        schema: item,
        pointer: at + key,
        parentPointer: node.pointer,
        parentKeyword: keyword,
        parent: node.schema,
        key,
      })
  }
}

const map = (walk: Walk, node: Visit, keyword: string, schemas: JsonObject): void => {
  const at = `${node.pointer}/${keyword}/`
  for (const key in schemas) {
    const item = schemas[key]
    if (isObject(item)) {
      const pointer = at + escapePointerToken(key)
      visit(walk, {
        schema: item,
        pointer,
        parentPointer: node.pointer,
        parentKeyword: keyword,
        parent: node.schema,
        key,
      })
    }
  }
}

// Where a step of a path through a schema lands, as the walk without `allKeys` sees it (`walkStep`).
/** A subschema the walk visits. */
export const AT_SCHEMA = 0
/** An object of subschemas (`properties`, `definitions`, …): its object members are visited. */
export const AT_MAP = 1
/** A position the walk does not visit. */
export const AT_OUTSIDE = 2

/**
 * The position of the object reached from an object at position `from` through `key` (`traverse` without
 * `allKeys`); only for an object value (an array or a primitive is not an object step).
 */
export const walkStep = (from: number, key: string): number => {
  if (from !== AT_SCHEMA) return from === AT_MAP ? AT_SCHEMA : AT_OUTSIDE
  const flags = KEYWORDS.get(key) ?? ANY
  if ((flags & MAP) !== 0) return AT_MAP
  return (flags & ONE) !== 0 ? AT_SCHEMA : AT_OUTSIDE
}

/**
 * Calls `callback` for the root object and every subschema object below it, depth first, members in key order.
 * With `allKeys`, an object under any member that is not a known non-schema keyword is walked as a subschema too.
 */
export const traverse = (root: unknown, allKeys: boolean, callback: Callback): void => {
  if (!isObject(root)) return
  const walk: Walk = { callback, one: allKeys ? ONE | ANY : ONE }
  visit(walk, {
    schema: root,
    pointer: "",
    parentPointer: undefined,
    parentKeyword: undefined,
    parent: undefined,
    key: undefined,
  })
}
