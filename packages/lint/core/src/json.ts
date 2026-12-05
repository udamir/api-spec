// Guards and accessors for untyped JSON-like data. Accessors read own properties only, never inherited members.

export type JsonObject = Readonly<Record<string, unknown>>

/** True for any non-null object, arrays included. */
export const isObjectLike = (value: unknown): value is object => typeof value === "object" && value !== null

/** True for a non-null, non-array object. */
export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** True for an object created by an object literal, `Object.create(null)` or `JSON.parse`. */
export const isPlainObject = (value: unknown): value is JsonObject => {
  if (!isObject(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

export const isString = (value: unknown): value is string => typeof value === "string"

export const hasOwn = (value: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(value, key)

/** Own property `key` of an object, or `undefined`. */
export const getProp = (value: unknown, key: string | number): unknown => {
  if (!isObjectLike(value) || !hasOwn(value, key)) return undefined
  const prop: unknown = Reflect.get(value, key)
  return prop
}

export const getString = (value: unknown, key: string): string | undefined => {
  const prop = getProp(value, key)
  return typeof prop === "string" ? prop : undefined
}

export const getObject = (value: unknown, key: string): JsonObject | undefined => {
  const prop = getProp(value, key)
  return isObject(prop) ? prop : undefined
}

export const getArray = (value: unknown, key: string): readonly unknown[] | undefined => {
  const prop = getProp(value, key)
  return Array.isArray(prop) ? (prop as readonly unknown[]) : undefined
}

/** Builds an object with an own member for every key, including `__proto__`. */
export const objectFromEntries = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> => {
  const out: Record<string, T> = {}
  for (const [key, value] of entries) setOwn(out, key, value)
  return out
}

/** Sets an own data property; `__proto__` is defined, not assigned, so it never changes the prototype. */
export const setOwn = <T>(target: Record<string, T>, key: string, value: T): void => {
  if (key === "__proto__")
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  else target[key] = value
}
