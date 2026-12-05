// Redocly's small helpers of the assertions (Redocly CLI 2.87.0 `utils/regex-from-string.ts`, `is-ordered.ts`,
// `get-intersection-length.ts`, `is-plain-object.ts`, MIT), and JavaScript's relational comparison for unknown values.

/** Redocly's `isPlainObject`: any object that is not an array. */
export const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Array.isArray(value)

/** `value[name]` as JavaScript reads it (a string's `length`; undefined for `null`, `undefined` and other members). */
export const memberOf = (value: unknown, name: string): unknown => {
  if ((typeof value === "object" && value !== null) || typeof value === "function") return Reflect.get(value, name)
  return typeof value === "string" && name === "length" ? value.length : undefined
}

/** `value.hasOwnProperty(name)` for objects; false for anything else. */
export const hasOwnMember = (value: unknown, name: string): boolean =>
  typeof value === "object" && value !== null && Object.hasOwn(value, name)

/** `Object.keys(value)` (the indexes of a string). */
export const keysOf = (value: unknown): string[] => (value === null || value === undefined ? [] : Object.keys(value))

const REGEX_TEXT = /^\/(.*)\/(.*)|(.*)/

/** Redocly's `regexFromString`: `/source/flags` or a source. Throws for an invalid expression, as Redocly does. */
export const regexFromString = (input: string): RegExp => {
  const matches = REGEX_TEXT.exec(input)
  const source = matches?.[1] === undefined || matches[1] === "" ? (matches?.[3] ?? "") : matches[1]
  return new RegExp(source, matches?.[2])
}

/** Redocly's `getIntersectionLength`: how many of `keys` are in `properties`. */
export const getIntersectionLength = (keys: readonly unknown[], properties: readonly unknown[]): number => {
  const props = new Set(properties)
  return keys.filter((key) => props.has(key)).length
}

const primitive = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") return value
  return Array.isArray(value) ? value.join(",") : "[object Object]"
}

/**
 * JavaScript's `a >= b` / `a <= b` as a sign: strings compare by code units, everything else as numbers; `NaN` when
 * the values are not comparable (both comparisons false).
 */
export const compareJs = (a: unknown, b: unknown): number => {
  const left = primitive(a)
  const right = primitive(b)
  if (typeof left === "string" && typeof right === "string") return left === right ? 0 : left < right ? -1 : 1
  return Number(left) - Number(right)
}

export interface OrderOptions {
  readonly direction?: unknown
  readonly property?: unknown
}

/** The values `isOrdered` compares: the items, or their `property`; undefined when an item has no such value. */
const sortKeys = (value: readonly unknown[], property: string | undefined): unknown[] | undefined => {
  if (property === undefined) return [...value]
  const keys = value.map((item) => memberOf(item, property))
  return keys.length > 1 && keys.some((key) => !key) ? undefined : keys
}

/** `current` follows `previous` in the direction: strings lower-cased when both are strings. */
const inOrder = (previous: unknown, current: unknown, direction: unknown): boolean => {
  const sign =
    typeof current === "string" && typeof previous === "string"
      ? compareJs(current.toLowerCase(), previous.toLowerCase())
      : compareJs(current, previous)
  return direction === "asc" ? sign >= 0 : sign <= 0
}

const propertyName = (raw: unknown): string | undefined =>
  (typeof raw === "string" && raw !== "") || (typeof raw === "number" && raw !== 0) ? String(raw) : undefined

/** Redocly's `isOrdered`: each item after the previous one (strings lower-cased; by `property` when given). */
export const isOrdered = (input: unknown, options: OrderOptions | string): boolean => {
  const value: readonly unknown[] = Array.isArray(input) ? input : typeof input === "string" ? input.split("") : []
  const { direction, property } = typeof options === "string" ? { direction: options, property: undefined } : options
  const keys = sortKeys(value, propertyName(property))
  return keys !== undefined && keys.every((key, index) => index === 0 || inOrder(keys[index - 1], key, direction))
}
