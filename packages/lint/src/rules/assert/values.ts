// Value assertions. Item assertions (`pattern`, `notPattern`, `casing`, `enum`, `disallowed`) check each item of an
// array subject, each key of a `keys: true` subject, else the value itself; the others check the subject as a whole.
// An item or subject of a type the assertion does not check fails with the type it has.

import { codePointCompare, isPlainObject } from "../../core/index.ts"
import { equal } from "@api-spec/jv"
import { notAllowed, quote, quoteList, typeMismatch, typeName } from "../../native/catalog/messages.ts"
import { CASING_NAMES, isCasing, type Casing } from "../../native/shared/naming/index.ts"
import { fail, itemsOf, subjectName, type Item } from "./messages.ts"
import type { Assertion, CheckEnv, Failure, Subject } from "./types.ts"

const FLAGS = /^[a-z]*$/

/**
 * A regular expression as declarative rules write it: `/source/flags` with exactly those flags, else the whole text as
 * the source with the `u` flag. Throws `SyntaxError` for an invalid one.
 */
export const patternRegExp = (text: string): RegExp => {
  const last = text.lastIndexOf("/")
  const flags = text.slice(last + 1)
  return text.startsWith("/") && last > 1 && FLAGS.test(flags)
    ? new RegExp(text.slice(1, last), flags)
    : new RegExp(text, "u")
}

/** The failures of an item check over the subject's items. */
const eachItem =
  (check: (item: Item) => string | undefined): Assertion =>
  (subject, env) =>
    itemsOf(subject, env).flatMap((item) => {
      const message = check(item)
      return message === undefined ? [] : [fail(message, item.path)]
    })

const notString = (item: Item): string => typeMismatch(item.label, typeName(item.value), "a string")

/** `pattern` (each string matches the expression) or `notPattern` (none does). */
export const patternAssertion = (text: string, negated: boolean): Assertion => {
  const expression = patternRegExp(text)
  return eachItem((item) => {
    if (typeof item.value !== "string") return notString(item)
    expression.lastIndex = 0
    const matches = expression.test(item.value)
    if (negated) return matches ? `${item.label} matches ${quote(text)}` : undefined
    return matches ? undefined : `${item.label} does not match ${quote(text)}`
  })
}

/** `casing`: a case style, with digits allowed after the first character unless `digits: false`. */
export interface CasingOptions {
  readonly type: Casing
  readonly digits?: boolean
}

/** `casing`: each string is in the case style. */
export const casingAssertion = (options: CasingOptions): Assertion => {
  const digits = options.digits ?? true
  const style = `${CASING_NAMES[options.type]}${digits ? "" : " without digits"}`
  return eachItem((item) => {
    if (typeof item.value !== "string") return notString(item)
    return isCasing(item.value, options.type, { digits }) ? undefined : `${item.label} is not ${style}`
  })
}

const isOneOf = (values: readonly unknown[], value: unknown): boolean => values.some((other) => equal(other, value))

/** `enum`: each item equals one of the values (JSON equality). */
export const enumAssertion = (values: readonly unknown[]): Assertion =>
  eachItem((item) => {
    if (isOneOf(values, item.value)) return undefined
    return values.length === 1
      ? `${item.label} is not ${quote(values[0])}`
      : `${item.label} is not one of ${quoteList(values)}`
  })

/** `disallowed`: no item equals one of the values. */
export const disallowedAssertion = (values: readonly unknown[]): Assertion =>
  eachItem((item) => (isOneOf(values, item.value) ? notAllowed(item.label) : undefined))

/** `const`: the subject equals the value (JSON equality). */
export const constAssertion =
  (expected: unknown): Assertion =>
  (subject, env) =>
    equal(subject.value, expected)
      ? []
      : [fail(`${subjectName(subject, env)} is ${quote(subject.value)}, not ${quote(expected)}`, subject.path)]

/** The size of a subject and what it counts; undefined for a value without one. */
const sizeOf = (subject: Subject): { readonly size: number; readonly unit: string } | undefined => {
  const { value } = subject
  // oxlint-disable-next-line typescript/no-misused-spread -- a string's length counts Unicode code points
  if (typeof value === "string") return { size: [...value].length, unit: "character" }
  if (Array.isArray(value)) return { size: value.length, unit: subject.keys ? "key" : "item" }
  return isPlainObject(value) ? { size: Object.keys(value).length, unit: "member" } : undefined
}

const counted = (n: number, unit: string): string => `${String(n)} ${unit}${n === 1 ? "" : "s"}`

/** `length` bounds: an exact size, or a range. */
export interface LengthRange {
  readonly min?: number
  readonly max?: number
}

/**
 * The size of the subject: the characters (Unicode code points) of a string, the items of an array (the keys of a
 * `keys: true` subject), the members of an object; any other value fails.
 */
const sizeAssertion =
  (check: (size: number) => string | undefined): Assertion =>
  (subject, env) => {
    const name = subjectName(subject, env)
    const measured = sizeOf(subject)
    if (measured === undefined)
      return [fail(typeMismatch(name, typeName(subject.value), "a string, an array or an object"), subject.path)]
    const problem = check(measured.size)
    return problem === undefined
      ? []
      : [fail(`${name} has ${counted(measured.size, measured.unit)}, ${problem}`, subject.path)]
  }

const within =
  (range: LengthRange) =>
  (size: number): string | undefined => {
    if (range.min !== undefined && size < range.min) return `fewer than ${String(range.min)}`
    if (range.max !== undefined && size > range.max) return `more than ${String(range.max)}`
    return undefined
  }

/** `minLength`: the size is at least `min`. */
export const minLengthAssertion = (min: number): Assertion => sizeAssertion(within({ min }))

/** `maxLength`: the size is at most `max`. */
export const maxLengthAssertion = (max: number): Assertion => sizeAssertion(within({ max }))

/** `length`: the size is exactly `n`, or within `{ min, max }`. */
export const lengthAssertion = (length: number | LengthRange): Assertion =>
  typeof length === "number"
    ? sizeAssertion((size) => (size === length ? undefined : `not ${String(length)}`))
    : sizeAssertion(within(length))

const notArray = (subject: Subject, env: CheckEnv): Failure =>
  fail(typeMismatch(subjectName(subject, env), typeName(subject.value), "an array"), subject.path)

/** `contains`: an array subject holds each of the values (JSON equality). */
export const containsAssertion =
  (values: readonly unknown[]): Assertion =>
  (subject, env) => {
    const list = subject.value
    if (!Array.isArray(list)) return [notArray(subject, env)]
    const name = subjectName(subject, env)
    return values
      .filter((value) => !isOneOf(list, value))
      .map((value) => fail(`${name} does not contain ${quote(value)}`, subject.path))
  }

/** `sortOrder`: the direction, and the member of each item to order by (else the items themselves). */
export interface SortOrder {
  readonly direction: "asc" | "desc"
  readonly property?: string
}

const sortKey = (item: unknown, property: string | undefined): unknown =>
  property === undefined ? item : isPlainObject(item) ? item[property] : undefined

const compareKeys = (a: string | number, b: string | number): number =>
  typeof a === "number" && typeof b === "number" ? a - b : codePointCompare(String(a), String(b))

const isOrderable = (keys: readonly unknown[]): keys is readonly (string | number)[] =>
  keys.every((key) => typeof key === "string") || keys.every((key) => typeof key === "number")

/**
 * `sortOrder`: the items of an array subject (or their `property`) are in ascending or descending order: numbers by
 * value, strings by code point. Reported once, at the first item out of order.
 */
export const sortOrderAssertion =
  (order: SortOrder): Assertion =>
  (subject, env) => {
    const list = subject.value
    if (!Array.isArray(list)) return [notArray(subject, env)]
    const name = subjectName(subject, env)
    const keys: readonly unknown[] = list.map((item: unknown) => sortKey(item, order.property))
    const what = order.property === undefined ? "items" : `values of ${quote(order.property)}`
    if (!isOrderable(keys)) return [fail(`${name} has ${what} that are not all strings or all numbers`, subject.path)]
    const sign = order.direction === "asc" ? 1 : -1
    const words = order.direction === "asc" ? "ascending" : "descending"
    for (const [index, current] of keys.entries()) {
      const previous = keys[index - 1]
      if (previous !== undefined && sign * compareKeys(previous, current) > 0) {
        const at = subject.keys ? String(current) : index
        return [
          fail(`${name} is not in ${words} order: ${quote(previous)} comes before ${quote(current)}`, [
            ...subject.path,
            at,
          ]),
        ]
      }
    }
    return []
  }
