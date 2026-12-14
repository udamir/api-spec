// Reproduces the schema object Spectral hands to Ajv for an OpenAPI example check, rebuilt only on the rare slow path
// of meta-schema validation: the resolved tree below a raw position (cut and broken references kept as `{ $ref }`),
// then oasExample's preparation (a JSON copy, `relaxRequired` for request/response scope; OpenAPI 2.0: a boolean
// `required` dropped) and oasSchema's OpenAPI 2.0 rewrite (`x-nullable: true` → `nullable: true`).

import { getProp, isObject, isObjectLike, objectFromEntries } from "./base.ts"
import type { Resources } from "./resources.ts"
import { traverse } from "./traverse.ts"

/** The resolved tree below `node`, as json-ref-resolver builds it: targets shared, cut references kept. */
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

/** oasSchema's OpenAPI 2.0 visit: `x-nullable: true` → `nullable: true`. */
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

/** oasExample + oasSchema preparation of a resolved schema. */
export const spectralCopy = (resolved: unknown, mode: CopyMode): unknown => {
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
