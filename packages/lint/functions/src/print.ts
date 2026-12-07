// Spectral's `printValue` (spectral-runtime), used in messages of the core functions.

import { isObjectLike, isPlainObject } from "@api-spec/lint-core"

const constructorName = (value: object): string | undefined => {
  if (!("constructor" in value)) return undefined
  const ctor: unknown = value.constructor
  const name: unknown = typeof ctor === "function" ? ctor.name : undefined
  return typeof name === "string" ? name : undefined
}

/** `undefined`, `Array[]`, a regular expression's source, a class name, `Object{}` or the JSON text of a primitive. */
export const printValue = (value: unknown): string => {
  if (value === undefined) return "undefined"
  if (typeof value === "function") return constructorName(value) ?? "Object{}"
  if (!isObjectLike(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return "Array[]"
  if (value instanceof RegExp) return value.source
  if (!isPlainObject(value)) return constructorName(value) ?? "Object{}"
  return "Object{}"
}
