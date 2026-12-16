// The prepared copy of a schema for an OpenAPI example check, rebuilt only on the rare slow path of meta-schema
// validation: the resolved tree below a raw position (cut and broken references kept as `{ $ref }`), then the
// preparation (a JSON copy, `relaxRequired` for request/response scope; OpenAPI 2.0: a boolean `required` dropped) and
// the OpenAPI 2.0 rewrite (`x-nullable: true` → `nullable: true`).

import { fromPointer, getProp, isObject, isObjectLike, objectFromEntries } from "../core/base.ts"
import type { Resources } from "../compile/resources.ts"
import { AT_OUTSIDE, AT_SCHEMA, traverse, walkStep } from "../compile/schema-walk.ts"

/** The resolved tree below `node`: local references replaced by their (shared) targets, cut and broken ones kept. */
export const resolvedView = (doc: Resources, node: unknown, memo = new Map<unknown, unknown>()): unknown => {
  if (!isObjectLike(node)) return node
  if (Array.isArray(node)) return node.map((item: unknown) => resolvedView(doc, item, memo))
  const ref = getProp(node, "$ref")
  if (typeof ref === "string" && !doc.cut.has(node) && !doc.broken.has(node) && ref.startsWith("#")) {
    const target = doc.get(ref)
    if (memo.has(target)) return memo.get(target)
    const view = resolvedView(doc, target, memo)
    memo.set(target, view)
    return view
  }
  return objectFromEntries(Object.keys(node).map((key) => [key, resolvedView(doc, getProp(node, key), memo)]))
}

/** A position of the resolved view: a local reference (not cut or broken) read as its target, followed to the end. */
const viewAt = (doc: Resources, value: unknown): unknown => {
  let at = value
  for (;;) {
    if (!isObject(at)) return at
    const ref = getProp(at, "$ref")
    if (typeof ref !== "string" || doc.cut.has(at) || doc.broken.has(at) || !ref.startsWith("#")) return at
    at = doc.get(ref)
  }
}

/**
 * The nullable message's test of one type error (`rewriteNullable`) on the copy `preparedCopy(resolvedView(doc, raw),
 * { oas2 })` makes, read from the document without making it: the schema at the error's `schemaPath` (object steps
 * only, as the copy has own members only) has `nullable: true`, or (OpenAPI 2.0) `x-nullable: true` where the copy's
 * subschema walk rewrites it.
 */
export const nullableAt = (doc: Resources, raw: unknown, schemaPath: string, oas2: boolean): boolean => {
  const path = fromPointer(schemaPath)
  let value = viewAt(doc, raw)
  let at = isObject(value) ? AT_SCHEMA : AT_OUTSIDE
  for (let i = 0; i < path.length - 1; i++) {
    if (!isObject(value)) return false
    const key = String(path[i])
    value = viewAt(doc, getProp(value, key))
    at = walkStep(at, key)
  }
  if (!isObject(value)) return false
  return getProp(value, "nullable") === true || (oas2 && at === AT_SCHEMA && getProp(value, "x-nullable") === true)
}

/** readOnly (request) or writeOnly (response) properties are not required (not below `not`). */
export const relaxRequired = (schema: unknown, readOnly: boolean, writeOnly: boolean): void => {
  if (!readOnly && !writeOnly) return
  const notPointers: string[] = []
  traverse(schema, false, ({ schema: fragment, pointer, parentPointer, parentKeyword, parent, key }) => {
    if (parentKeyword === "not") {
      notPointers.push(pointer)
      return
    }
    if (underNot(parentPointer, notPointers)) return
    const flagged = (fragment["readOnly"] === true && readOnly) || (fragment["writeOnly"] === true && writeOnly)
    if (flagged && parentKeyword === "properties" && parent !== undefined) relax(parent, key)
  })
}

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

/** OpenAPI 2.0: `x-nullable: true` → `nullable: true` in every subschema. */
const rewriteXNullable = (schema: unknown): void => {
  traverse(schema, false, ({ schema: fragment }) => {
    if (fragment["x-nullable"] !== true) return
    Reflect.set(fragment, "nullable", true)
    Reflect.deleteProperty(fragment, "x-nullable")
  })
}

export interface CopyMode {
  readonly oas2: boolean
  readonly readOnly: boolean
  readonly writeOnly: boolean
}

/** The preparation of a resolved schema: a JSON copy, `required` relaxed by scope, OpenAPI 2.0 rewrites. */
export const preparedCopy = (resolved: unknown, mode: CopyMode): unknown => {
  let schema = resolved
  if (mode.oas2 && isObject(schema) && typeof schema["required"] === "boolean") {
    const { required: _, ...rest } = schema
    schema = rest
  }
  const copy: unknown = JSON.parse(JSON.stringify(schema))
  relaxRequired(copy, mode.readOnly, mode.writeOnly)
  if (mode.oas2) rewriteXNullable(copy)
  return copy
}
