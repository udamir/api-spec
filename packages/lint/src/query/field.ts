// Spectral's `then.field` targets (`getLintTargets`): `@key`, a jsonpath-plus expression, or a dot and bracket path
// read as lodash 4.18.1's `get` reads it (behaviour reproduced, written independently, checked against it).

import { hasOwn, isObjectLike, type Segment } from "../core/index.ts"
import { member } from "./js-ops.ts"
import { fieldPathOf, isFieldKey } from "./field-path.ts"
import { QueryPlan } from "./plan.ts"
import type { FieldTarget } from "./types.ts"

/** One step of a path over JSON values: own members, and `length` and indexes of strings; nothing below other values. */
const readField = (value: unknown, key: Segment): unknown => {
  if (typeof value === "string") return member(value, key)
  return isObjectLike(value) && hasOwn(value, key) ? member(value, key) : undefined
}

/** The value at `field`: the member named `field` when it is one key (`isFieldKey`), else the value at its path. */
const getField = (object: object, field: string): unknown => {
  const path: readonly Segment[] = isFieldKey(field, object) ? [field] : fieldPathOf(field)
  // a path of no keys (`[.[`) reads nothing
  if (path.length === 0) return undefined
  let value: unknown = object
  for (const key of path) value = readField(value, key)
  return value
}

const fieldPlans = new Map<string, QueryPlan>()

const jsonPathTargets = (value: object, field: string): FieldTarget[] => {
  let plan = fieldPlans.get(field)
  if (plan === undefined) fieldPlans.set(field, (plan = new QueryPlan([field], { jsonPathPlus: true })))
  const targets: FieldTarget[] = []
  plan.run(value, (_expression, path, target) => targets.push({ path, value: target }))
  return targets
}

const targetsOf = (value: object, field: string): FieldTarget[] => {
  if (field === "@key") return Object.keys(value).map((key) => ({ path: [key], value: key }))
  // jsonpath-plus reads `$ref` (a `$` not followed by `.` or `[`) as the member `$ref`, not as the root
  if (field.startsWith("$")) return jsonPathTargets(value, /^\$(?:$|[.[])/.test(field) ? field : `$.${field}`)
  return [{ path: [...fieldPathOf(field)], value: getField(value, field) }]
}

/**
 * The targets of a rule's `then` on a given node: each key for `@key`, the matches of a jsonpath-plus expression for
 * a field starting with `$`, else the path `toFieldPath` reads. Without a field, or on a primitive, the node itself; when nothing
 * matches, one target with an empty path and an `undefined` value. Paths are relative to the given node.
 */
export const selectField = (value: unknown, field: string | undefined): FieldTarget[] => {
  if (!isObjectLike(value) || field === undefined) return [{ path: [], value }]
  const targets = targetsOf(value, field)
  return targets.length > 0 ? targets : [{ path: [], value: undefined }]
}
