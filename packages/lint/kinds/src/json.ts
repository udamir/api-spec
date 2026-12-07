// Guards and accessors for untyped JSON-like data (the package depends on no other lint package, so these few are its
// own; they behave as `@api-spec/lint-core`'s). Accessors read own properties only, never inherited members.

export const isObjectLike = (value: unknown): value is object => typeof value === "object" && value !== null

export const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** True for an object created by an object literal, `Object.create(null)` or `JSON.parse`. */
export const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (!isObject(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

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

/** ASCII-only lower case (locale-independent, as `@api-spec/lint-model`'s `asciiLower`). */
export const asciiLower = (text: string): string =>
  text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))
