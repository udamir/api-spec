// The schema walk and schema rewrites of Spectral's oasExample function. The walk reproduces the visit order and
// callback arguments of json-schema-traverse 1.0.0 as Spectral runs it on its schema copies: own members only, and a
// member named like an `Object.prototype` member (`constructor`, `toString`, ...) read as a keyword that holds a list
// or a map of subschemas. Written from the JSON Schema keyword lists (draft 4 to 2020-12) and black-box tests against
// json-schema-traverse and the earlier behaviour (test/examples/spectral-traverse.differential.test.ts).

import { escapePointerToken, isObject } from "../base.ts"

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

const flagsOf = (keyword: string): number => KEYWORDS.get(keyword) ?? (keyword in Object.prototype ? LIST | MAP : ANY)

type Schema = Readonly<Record<string, unknown>>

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
  readonly callback: Callback
  /** The flags under which an object value is one subschema. */
  readonly one: number
}

/** A visit with the schema typed for member reads. */
interface Node extends Visit {
  readonly schema: Schema
}

const visit = (walk: Walk, node: Node): void => {
  walk.callback(node)
  const schema = node.schema
  for (const keyword of Object.keys(schema)) member(walk, node, keyword, schema[keyword])
}

const member = (walk: Walk, node: Node, keyword: string, value: unknown): void => {
  const flags = flagsOf(keyword)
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

const list = (walk: Walk, node: Node, keyword: string, items: readonly unknown[]): void => {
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

const map = (walk: Walk, node: Node, keyword: string, schemas: Schema): void => {
  const at = `${node.pointer}/${keyword}/`
  for (const key of Object.keys(schemas)) {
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

/** Calls `callback` for the root object and every subschema object below it, depth first, members in key order. */
export const traverse = (schema: unknown, allKeys: boolean, callback: Callback): void => {
  if (!isObject(schema)) return
  const walk: Walk = { callback, one: allKeys ? ONE | ANY : ONE }
  visit(walk, {
    schema,
    pointer: "",
    parentPointer: undefined,
    parentKeyword: undefined,
    parent: undefined,
    key: undefined,
  })
}

/** True for a keyword whose value holds subschemas; `Object.prototype` names and other members are not keywords. */
const holdsSchemas = (keyword: string): boolean => (KEYWORDS.get(keyword) ?? 0) !== 0

/** Spectral's `cleanSchema`: deletes `id` from every object found below a member that is not a schema keyword. */
export const cleanSchema = (schema: unknown): void => {
  traverse(schema, true, ({ schema: fragment, parentKeyword }) => {
    if (parentKeyword !== undefined && !holdsSchemas(parentKeyword)) Reflect.deleteProperty(fragment, "id")
  })
}

/** oasExample's `relaxRequired`: readOnly (request) or writeOnly (response) properties are not required. */
export const relaxRequired = (schema: unknown, readOnly: boolean, writeOnly: boolean): void => {
  if (!readOnly && !writeOnly) return
  const notPointers: string[] = []
  traverse(schema, false, ({ schema: fragment, pointer, parentPointer, parentKeyword, parent, key }) => {
    if (parentKeyword === "not") {
      notPointers.push(pointer)
      return
    }
    if (underNot(parentPointer, notPointers)) return
    const flagged =
      (readOnly && Reflect.get(fragment, "readOnly") === true) ||
      (writeOnly && Reflect.get(fragment, "writeOnly") === true)
    if (flagged && parentKeyword === "properties" && parent !== undefined) relax(parent, key)
  })
}

/** True when `pointer` is one of the `not` subschemas or below one. */
const underNot = (pointer: string | undefined, notPointers: readonly string[]): boolean =>
  pointer !== undefined && notPointers.some((p) => pointer === p || pointer.startsWith(`${p}/`))

/** Drops `name` from the parent's `required` list, and the list when it becomes empty. */
const relax = (parent: object, name: unknown): void => {
  const required: unknown = Reflect.get(parent, "required")
  if (!Array.isArray(required)) return
  const relaxed = required.filter((item: unknown) => item !== name)
  if (relaxed.length === 0) Reflect.deleteProperty(parent, "required")
  else Reflect.set(parent, "required", relaxed)
}

/** oasSchema's OpenAPI 2.0 rewrite: `x-nullable: true` becomes `nullable: true`. */
export const nullableFromExtension = (schema: unknown): void => {
  traverse(schema, false, ({ schema: fragment }) => {
    if (Reflect.get(fragment, "x-nullable") !== true) return
    Reflect.set(fragment, "nullable", true)
    Reflect.deleteProperty(fragment, "x-nullable")
  })
}
