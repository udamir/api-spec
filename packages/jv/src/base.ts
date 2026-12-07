// The few helpers the validator shares with the linter's core, kept here so `@api-spec/jv` depends on no other package:
// guards and own-member accessors for untyped JSON-like data, checked indexed access, and JSON Pointer tokens.

/** One step of a path in a JSON value: an object key or an array index. */
export type Segment = string | number

/** A path in a JSON value, from its root: object keys and array indexes. */
export type JsonPath = readonly Segment[]

export type JsonObject = Readonly<Record<string, unknown>>

/** Item at `index`; throws a RangeError when the index is outside the list (a programming error). */
export const itemAt = <T>(items: ArrayLike<T>, index: number): T => {
  if (index < 0 || index >= items.length) throw new RangeError(`Index ${index} is outside 0..${items.length - 1}`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the bounds are checked on the line above
  return items[index] as T
}

/** The message of an error, or the value as a string. */
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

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

const hasOwn = (value: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(value, key)

/** Own property `key` of an object, or `undefined`. */
export const getProp = (value: unknown, key: string | number): unknown => {
  if (!isObjectLike(value) || !hasOwn(value, key)) return undefined
  const prop: unknown = Reflect.get(value, key)
  return prop
}

/** Sets an own data property; `__proto__` is defined, not assigned, so it never changes the prototype. */
const setOwn = <T>(target: Record<string, T>, key: string, value: T): void => {
  if (key === "__proto__")
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  else target[key] = value
}

/** Builds an object with an own member for every key, including `__proto__`. */
export const objectFromEntries = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> => {
  const out: Record<string, T> = {}
  for (const [key, value] of entries) setOwn(out, key, value)
  return out
}

/** Escapes one pointer token: `~` → `~0`, `/` → `~1`. */
export const escapePointerToken = (token: string): string =>
  token.includes("~") || token.includes("/") ? token.replace(/~/g, "~0").replace(/\//g, "~1") : token

/** Unescapes one pointer token: `~1` → `/`, `~0` → `~`. */
export const unescapePointerToken = (token: string): string =>
  token.includes("~") ? token.replace(/~1/g, "/").replace(/~0/g, "~") : token

const safeDecode = (token: string): string => {
  try {
    return decodeURIComponent(token)
  } catch {
    return token
  }
}

/** Path of a plain JSON Pointer or a `#`-fragment pointer (`#/a/b`); `%`-escapes are decoded in fragments. */
export const fromPointer = (pointer: string): string[] => {
  const fragment = pointer.startsWith("#")
  const body = fragment ? pointer.slice(1) : pointer
  if (body === "") return []
  const tokens = body.slice(body.startsWith("/") ? 1 : 0).split("/")
  return tokens.map((token) => unescapePointerToken(fragment ? safeDecode(token) : token))
}
