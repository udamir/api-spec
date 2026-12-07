// Helpers of spectral-rulesets' OpenAPI functions: `getAllOperations` and the loose object test (arrays included).

import { isPlainObject } from "../../../core/index.ts"

const OPERATION_KEYS: ReadonlySet<string> = new Set([
  "get",
  "head",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "trace",
])

/** `utils/isObject`: any non-null object, arrays included. */
export const isObjectLoose = (value: unknown): value is object => typeof value === "object" && value !== null

/** Member as JavaScript reads it (`value[key]`, inherited members included). */
export const read = (value: object, key: string | number): unknown => {
  const member: unknown = Reflect.get(value, key)
  return member
}

export interface OperationItem {
  readonly path: string
  readonly operation: string
  readonly value: object
}

/** Operations (plain objects under the eight HTTP method keys) of the plain path items of `paths`. */
export const getAllOperations = (paths: unknown): OperationItem[] => {
  const out: OperationItem[] = []
  if (!isPlainObject(paths)) return out
  for (const [path, item] of Object.entries(paths)) {
    if (!isPlainObject(item)) continue
    for (const [operation, value] of Object.entries(item))
      if (isPlainObject(value) && OPERATION_KEYS.has(operation)) out.push({ path, operation, value })
  }
  return out
}
