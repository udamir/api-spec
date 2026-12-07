// JavaScript's reading semantics, as spectral-rulesets' Arazzo functions rely on them: they read members without
// checks, so a document of an unexpected shape makes them throw (and Spectral's lint fail) where a member access,
// an `in` test or a string or array method meets a value of another type. These helpers read and throw at the same
// places, so the functions return or throw exactly where Spectral's do (D-07 turns a throw into a rule error).

import { isObjectLike } from "../../../core/index.ts"

/** JavaScript's truthiness (`!!value`). */
export const truthy = (value: unknown): boolean => Boolean(value)

/** `value[key]`: a TypeError for `null` and `undefined`, inherited members included, primitives boxed. */
export const member = (value: unknown, key: string | number): unknown => {
  if (value === null || value === undefined) throw new TypeError(`Cannot read properties of ${String(value)}`)
  const found: unknown = Reflect.get(Object(value), key)
  return found
}

/** `value?.[key]`. */
export const optional = (value: unknown, key: string | number): unknown =>
  value === null || value === undefined ? undefined : member(value, key)

/** `key in value`: a TypeError unless `value` is an object (inherited members included). */
export const has = (key: string, value: unknown): boolean => {
  if (!isObjectLike(value) && typeof value !== "function") throw new TypeError(`Cannot use 'in' to search for ${key}`)
  return Reflect.has(value, key)
}

/** A value an array method is called on (`value.forEach(…)`): a TypeError unless it is an array. */
export const list = (value: unknown): readonly unknown[] => {
  if (!Array.isArray(value)) throw new TypeError("not an array")
  const items: readonly unknown[] = value
  return items
}

/** A value a string method is called on (`value.startsWith(…)`): a TypeError unless it is a string. */
export const text = (value: unknown): string => {
  if (typeof value !== "string") throw new TypeError("not a string")
  return value
}

/** A template literal's conversion of a value (`${value}`). */
export const show = (value: unknown): string => String(value)
