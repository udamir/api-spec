// Spectral's `then.field` targets (`getLintTargets`): `@key`, a jsonpath-plus expression, or a lodash path.

import { hasOwn, isObjectLike, type Segment } from "@fast-lint/core"
import { member } from "./js-ops.ts"
import { QueryPlan } from "./plan.ts"
import type { FieldTarget } from "./types.ts"

/** lodash's `rePropName`: a name, a bracketed number or quoted string, or an empty name between separators. */
const PROP_NAME = /[^.[\]]+|\[(?:(-?\d+(?:\.\d+)?)|(["'])((?:(?!\2)[^\\]|\\.)*?)\2)\]|(?=(?:\.|\[\])(?:\.|\[\]|$))/g
const ESCAPE_CHAR = /\\(\\)?/g
const DEEP_PROP = /\.|\[(?:[^[\]]*|(["'])(?:(?!\1)[^\\]|\\.)*?\1)\]/
const PLAIN_PROP = /^\w*$/

/** lodash's `toPath` for a string: `a.b[0]['c.d']` → `["a", "b", "0", "c.d"]`. */
export const toFieldPath = (field: string): string[] => {
  const path = field.startsWith(".") ? [""] : []
  for (const match of field.matchAll(PROP_NAME)) {
    const [text, number, quote, quoted] = match
    path.push(quote !== undefined && quoted !== undefined ? quoted.replace(ESCAPE_CHAR, "$1") : (number ?? text))
  }
  return path
}

/** lodash's `isKey`: whether `get` reads `field` as one key instead of a path. */
const isKey = (field: string, object: object): boolean =>
  PLAIN_PROP.test(field) || !DEEP_PROP.test(field) || Reflect.has(object, field)

/** One step of lodash's `get` over JSON values: own members, and `length` and indexes of strings. */
const readField = (value: unknown, key: Segment): unknown => {
  if (typeof value === "string") return member(value, key)
  return isObjectLike(value) && hasOwn(value, key) ? member(value, key) : undefined
}

/** lodash's `get(object, field)`. */
const getField = (object: object, field: string): unknown => {
  const path: readonly Segment[] = isKey(field, object) ? [field] : toFieldPath(field)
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
  return [{ path: toFieldPath(field), value: getField(value, field) }]
}

/**
 * The targets of a rule's `then` on a given node: each key for `@key`, the matches of a jsonpath-plus expression for
 * a field starting with `$`, else the lodash path. Without a field, or on a primitive, the node itself; when nothing
 * matches, one target with an empty path and an `undefined` value. Paths are relative to the given node.
 */
export const selectField = (value: unknown, field: string | undefined): FieldTarget[] => {
  if (!isObjectLike(value) || field === undefined) return [{ path: [], value }]
  const targets = targetsOf(value, field)
  return targets.length > 0 ? targets : [{ path: [], value: undefined }]
}
