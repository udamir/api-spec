// Value assertions: `pattern`, `notPattern`, `casing`, `enum`, `const`, `disallowed` (per item of an array subject or
// of `keys`), `minLength`, `maxLength`, `length`, `contains`, `sortOrder`. Spectral's input checks and messages where a
// Spectral core function does the same check (`pattern`, `casing`, `enumeration`, `length`).

import { isPlainObject } from "../../core/index.ts"
import { equal } from "@api-spec/jv"
import { casingRegExp, type CasingOptions } from "../spectral/core/casing.ts"
import { patternRegExp } from "../spectral/core/pattern.ts"
import { printValue } from "../spectral/print.ts"
import { fail, itemsOf, PROPERTY, valueText, type Item } from "./messages.ts"
import type { Assertion, Failure } from "./types.ts"

type ItemCheck = (item: Item) => Failure | undefined

/** An assertion applied to the subject, or to every item when the subject is an array. */
const perItem =
  (check: ItemCheck): Assertion =>
  (subject) =>
    itemsOf(subject).flatMap((item) => check(item) ?? [])

const isString = (value: unknown): value is string => typeof value === "string"

export const patternAssertion = (pattern: string, negated: boolean): Assertion =>
  perItem((item) => {
    if (!isString(item.value) || patternRegExp(pattern).test(item.value) !== negated) return undefined
    const verb = negated ? "must not match" : "must match"
    return fail(`${valueText(item)} ${verb} the pattern ${printValue(pattern)}`, item.path)
  })

/** Spectral's `casing`: a non-empty string; a lone leading separator passes when it is allowed. */
export const casingAssertion = (options: CasingOptions): Assertion =>
  perItem((item) => {
    const { value } = item
    if (!isString(value) || value === "") return undefined
    if (value.length === 1 && options.separator?.allowLeading === true && value === options.separator.char)
      return undefined
    return casingRegExp(options).test(value) ? undefined : fail(`must be ${options.type} case`, item.path)
  })

type Primitive = string | number | boolean | null

const isPrimitive = (value: unknown): value is Primitive =>
  value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean"

/** Spectral's `enumeration`: a primitive value is one of `values`. */
export const enumAssertion = (values: readonly unknown[]): Assertion =>
  perItem((item) =>
    !isPrimitive(item.value) || values.includes(item.value)
      ? undefined
      : fail(
          `${valueText(item)} must be equal to one of the allowed values: ${values.map(printValue).join(", ")}`,
          item.path,
        ),
  )

export const disallowedAssertion = (values: readonly unknown[]): Assertion =>
  perItem((item) =>
    isPrimitive(item.value) && values.includes(item.value)
      ? fail(`${valueText(item)} must not be one of: ${values.map(printValue).join(", ")}`, item.path)
      : undefined,
  )

export const constAssertion = (expected: unknown): Assertion =>
  perItem((item) =>
    equal(item.value, expected)
      ? undefined
      : fail(`${valueText(item)} must be equal to ${printValue(expected)}`, item.path),
  )

/** The length of a string or array, the number of keys of an object; undefined for anything else. */
const sizeOf = (value: unknown): number | undefined => {
  if (isString(value) || Array.isArray(value)) return value.length
  return isPlainObject(value) ? Object.keys(value).length : undefined
}

export const minLengthAssertion =
  (min: number): Assertion =>
  (subject) => {
    const size = sizeOf(subject.value)
    return size === undefined || size >= min
      ? []
      : [fail(`${PROPERTY}must have a length of at least ${min}`, subject.path)]
  }

export const maxLengthAssertion =
  (max: number): Assertion =>
  (subject) => {
    const size = sizeOf(subject.value)
    return size === undefined || size <= max
      ? []
      : [fail(`${PROPERTY}must have a length of at most ${max}`, subject.path)]
  }

export interface LengthRange {
  readonly min?: number
  readonly max?: number
}

/** Spectral's `length` (a number is measured as itself), or an exact length. */
export const lengthAssertion =
  (length: number | LengthRange): Assertion =>
  (subject) => {
    const value = subject.value
    const size = typeof value === "number" ? value : sizeOf(value)
    if (size === undefined) return []
    if (typeof length === "number")
      return size === length ? [] : [fail(`${PROPERTY}must have a length of ${length}`, subject.path)]
    const failures: Failure[] = []
    if (length.min !== undefined && size < length.min)
      failures.push(fail(`${PROPERTY}must be longer than ${printValue(length.min)}`, subject.path))
    if (length.max !== undefined && size > length.max)
      failures.push(fail(`${PROPERTY}must be shorter than ${printValue(length.max)}`, subject.path))
    return failures
  }

/** Every listed value is an item of the subject (a string subject counts as a list of one). */
export const containsAssertion =
  (values: readonly unknown[]): Assertion =>
  (subject) => {
    const value = subject.value
    const list: readonly unknown[] | undefined = Array.isArray(value) ? value : isString(value) ? [value] : undefined
    if (list === undefined) return []
    return values
      .filter((expected) => !list.some((item) => equal(item, expected)))
      .map((expected) => fail(`${PROPERTY}must contain ${printValue(expected)}`, subject.path))
  }

export interface SortOrder {
  readonly direction: "asc" | "desc"
  readonly property?: string
}

const sortKey = (item: unknown, property: string | undefined): unknown => {
  const key: unknown = property === undefined ? item : isPlainObject(item) ? item[property] : undefined
  return isString(key) ? key.toLowerCase() : key
}

/** `a <= b` for two numbers or two strings; other pairs are not ordered. */
const notAfter = (a: unknown, b: unknown): boolean => {
  if (typeof a === "number" && typeof b === "number") return a <= b
  return isString(a) && isString(b) && a <= b
}

const ordered = (keys: readonly unknown[], direction: "asc" | "desc"): boolean =>
  keys.every((key, index) => {
    if (index === 0) return true
    const previous = keys[index - 1]
    return direction === "asc" ? notAfter(previous, key) : notAfter(key, previous)
  })

/** Redocly's `sortOrder`: items (or their `property`) in order, strings compared lower-cased. */
export const sortOrderAssertion =
  (order: SortOrder): Assertion =>
  (subject) => {
    const value = subject.value
    if (!Array.isArray(value)) return []
    const keys = value.map((item: unknown) => sortKey(item, order.property))
    if (ordered(keys, order.direction)) return []
    const how = order.direction === "asc" ? "ascending" : "descending"
    const by = order.property === undefined ? "" : ` by "${order.property}"`
    return [fail(`${PROPERTY}must be sorted in ${how} order${by}`, subject.path)]
  }
