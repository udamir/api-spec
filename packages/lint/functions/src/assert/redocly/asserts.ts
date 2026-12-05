// Redocly's assertion functions (Redocly CLI 2.87.0 `rules/common/assertions/asserts.ts`, MIT), ported with their
// signatures, messages, locations and table order, so Redocly's own unit tests run against them. Values are what
// Redocly passes: a property's value, or the keys of the subject (its items when it is a list). `schema` is in
// `schema.ts`.

import type { Location } from "./location.ts"
import { schemaAssert } from "./schema.ts"
import type { AssertionFn, AssertionFnContext, AssertResult } from "./types.ts"
import {
  compareJs,
  getIntersectionLength,
  hasOwnMember,
  isOrdered,
  isPlainObject,
  memberOf,
  regexFromString,
  type OrderOptions,
} from "./utils.ts"

const isString = (value: unknown): value is string => typeof value === "string"

const valuesOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

/** A string subject is reported at its place, an item of a list or of the keys on its key. */
const itemLocation = (value: unknown, base: Location, item: unknown): Location =>
  isString(value) ? base : base.child(childKey(item)).key()

/** `pattern` and `notPattern` report an item at the key of the subject when the value as written is no object. */
const patternLocation = (value: unknown, rawValue: unknown, base: Location, item: unknown): Location => {
  if (isString(value)) return base
  return isPlainObject(rawValue) ? base.child(childKey(item)).key() : base.key()
}

const childKey = (item: unknown): string | number => (typeof item === "number" ? item : String(item))

const results = (list: readonly (AssertResult | undefined)[]): AssertResult[] =>
  list.filter((item) => item !== undefined)

/** Nothing to check: the property does not exist or is an object. */
const skipped = (value: unknown): boolean => value === undefined || isPlainObject(value)

const patternAssert =
  (negated: boolean): AssertionFn =>
  (value, condition, { baseLocation, rawValue }) => {
    if (skipped(value)) return []
    const text = String(condition)
    const regex = regexFromString(text)
    const verb = negated ? "should not match" : "should match"
    return results(
      valuesOf(value).map((item) =>
        regex.test(String(item)) === negated
          ? {
              message: `${JSON.stringify(item)} ${verb} a regex ${text}`,
              location: patternLocation(value, rawValue, baseLocation, item),
            }
          : undefined,
      ),
    )
  }

const listOf = (condition: unknown): readonly unknown[] => (Array.isArray(condition) ? condition : [])

const membership =
  (reportWhenIncluded: boolean, text: string): AssertionFn =>
  (value, condition, { baseLocation }) => {
    if (skipped(value)) return []
    const list = listOf(condition)
    return results(
      valuesOf(value).map((item) =>
        list.includes(item) === reportWhenIncluded
          ? { message: `${JSON.stringify(item)} ${text}`, location: itemLocation(value, baseLocation, item) }
          : undefined,
      ),
    )
  }

const presence =
  (test: (value: unknown) => boolean, failed: readonly [string, string]): AssertionFn =>
  (value, condition, { baseLocation }) => {
    const expected = condition === undefined || Boolean(condition)
    if (test(value) === expected) return []
    return [{ message: expected ? failed[0] : failed[1], location: baseLocation }]
  }

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)

/** `value.length` as JavaScript reads it (undefined for values without one). */
const lengthOf = (value: unknown): unknown => memberOf(value, "length")

const lengthAssert =
  (atLeast: boolean): AssertionFn =>
  (value, condition, { baseLocation }) => {
    if (value === undefined) return []
    const length = lengthOf(value)
    const ok = atLeast ? compareJs(length, condition) >= 0 : compareJs(length, condition) <= 0
    if (ok) return []
    const message = `Should have ${atLeast ? "at least" : "at most"} ${String(condition)} characters`
    return [{ message, location: baseLocation }]
  }

const CASINGS: Readonly<Record<string, RegExp>> = {
  camelCase: /^[a-z][a-zA-Z0-9]*$/,
  "kebab-case": /^([a-z][a-z0-9]*)(-[a-z0-9]+)*$/,
  snake_case: /^([a-z][a-z0-9]*)(_[a-z0-9]+)*$/,
  PascalCase: /^[A-Z][a-zA-Z0-9]+$/,
  MACRO_CASE: /^([A-Z][A-Z0-9]*)(_[A-Z0-9]+)*$/,
  "COBOL-CASE": /^([A-Z][A-Z0-9]*)(-[A-Z0-9]+)*$/,
  flatcase: /^[a-z][a-z0-9]+$/,
}

/** `String#match` with an unknown casing matches everything (`match(undefined)`). */
const matchesCasing = (item: unknown, casing: unknown): boolean => {
  const regex = typeof casing === "string" && Object.hasOwn(CASINGS, casing) ? CASINGS[casing] : undefined
  return regex === undefined || regex.test(String(item))
}

const casingAssert: AssertionFn = (value, condition, { baseLocation }) => {
  if (skipped(value)) return []
  return results(
    valuesOf(value).map((item) =>
      matchesCasing(item, condition)
        ? undefined
        : {
            message: `${JSON.stringify(item)} should use ${String(condition)}`,
            location: itemLocation(value, baseLocation, item),
          },
    ),
  )
}

/** Objects without a property to sort them by. */
const unsortable = (value: unknown, property: unknown): boolean =>
  Array.isArray(value) && value.length > 0 && isPlainObject(value[0]) && !isTruthy(property)

const sortOrderAssert: AssertionFn = (value, condition, { baseLocation }) => {
  const options: OrderOptions = isPlainObject(condition) ? condition : { direction: condition }
  const { direction, property } = options
  if (unsortable(value, property))
    return [{ message: "Please define a property to sort objects by", location: baseLocation }]
  if (value === undefined || isOrdered(value, options)) return []
  const order = direction === "asc" ? "an ascending" : "a descending"
  const by = isTruthy(property) ? ` by property ${String(property)}` : ""
  return [{ message: `Should be sorted in ${order} order${by}`, location: baseLocation }]
}

const isTruthy = (value: unknown): boolean => Boolean(value)

const keysOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

const namesOf = (condition: unknown): string => listOf(condition).map(String).join(", ")

const keysAssert =
  (valid: (count: number, size: number) => boolean, message: (names: string) => string): AssertionFn =>
  (value, condition, { baseLocation }) =>
    valid(getIntersectionLength(keysOf(value), listOf(condition)), listOf(condition).length)
      ? []
      : [{ message: message(namesOf(condition)), location: baseLocation.key() }]

const requiredAssert: AssertionFn = (value, condition, { baseLocation }) =>
  results(
    listOf(condition).map((key) =>
      keysOf(value).includes(key) ? undefined : { message: `${String(key)} is required`, location: baseLocation.key() },
    ),
  )

const containsAssert: AssertionFn = (value, condition, { baseLocation }) => {
  if (skipped(value)) return []
  const list = valuesOf(value)
  return results(
    listOf(condition).map((word) =>
      list.includes(word) ? undefined : { message: `${String(word)} should be in the list`, location: baseLocation },
    ),
  )
}

/** `ref: true` / `ref: false`: the value as written is (or is not) a reference. */
const refUse = (condition: boolean, hasRef: boolean, location: Location): AssertResult[] =>
  condition === hasRef ? [] : [{ message: condition ? "should use $ref" : "should not use $ref", location }]

const refAssert: AssertionFn = (_value, condition, { baseLocation, rawValue }) => {
  if (rawValue === undefined) return []
  const hasRef = hasOwnMember(rawValue, "$ref")
  const location = hasRef ? baseLocation : baseLocation.key()
  if (typeof condition === "boolean") return refUse(condition, hasRef, location)
  const text = String(condition)
  if (hasRef && regexFromString(text).test(String(memberOf(rawValue, "$ref")))) return []
  return [{ message: `$ref value should match ${text}`, location }]
}

const constAssert: AssertionFn = (value, condition, { baseLocation }) => {
  if (value === undefined) return []
  const text = `should be equal ${JSON.stringify(condition)}`
  if (!Array.isArray(value))
    return value === condition ? [] : [{ message: `${JSON.stringify(value)} ${text}`, location: baseLocation }]
  return results(
    value.map((item: unknown) =>
      item === condition
        ? undefined
        : { message: `${JSON.stringify(item)} ${text}`, location: baseLocation.child(childKey(item)).key() },
    ),
  )
}

/** Redocly's assertions by name. */
export const asserts: Readonly<Record<string, AssertionFn>> = {
  pattern: patternAssert(false),
  notPattern: patternAssert(true),
  enum: membership(false, "should be one of the predefined values"),
  defined: presence((value) => value !== undefined, ["Should be defined", "Should be not defined"]),
  required: requiredAssert,
  contains: containsAssert,
  disallowed: membership(true, "is disallowed"),
  const: constAssert,
  nonEmpty: presence((value) => !isEmpty(value), ["Should not be empty", "Should be empty"]),
  minLength: lengthAssert(true),
  maxLength: lengthAssert(false),
  casing: casingAssert,
  sortOrder: sortOrderAssert,
  mutuallyExclusive: keysAssert(
    (count) => count < 2,
    (names) => `${names} keys should be mutually exclusive`,
  ),
  mutuallyRequired: keysAssert(
    (count, size) => count === 0 || count === size,
    (names) => `Properties ${names} are mutually required`,
  ),
  requireAny: keysAssert(
    (count) => count >= 1,
    (names) => `Should have any of ${names}`,
  ),
  ref: refAssert,
  schema: schemaAssert,
}

/** The order Redocly applies its assertions in (`keysOf(asserts)`), before plugin functions. */
export const ASSERT_ORDER: readonly string[] = Object.keys(asserts)

/** Assertions that run on the keys of the subject (no `property`). */
export const RUN_ON_KEYS: ReadonlySet<string> = new Set([
  "mutuallyExclusive",
  "mutuallyRequired",
  "enum",
  "pattern",
  "notPattern",
  "minLength",
  "maxLength",
  "casing",
  "sortOrder",
  "disallowed",
  "required",
  "requireAny",
  "ref",
  "const",
  "defined",
])

/** Assertions that run on a property's value. */
export const RUN_ON_VALUES: ReadonlySet<string> = new Set([
  "pattern",
  "notPattern",
  "enum",
  "defined",
  "nonEmpty",
  "minLength",
  "maxLength",
  "casing",
  "sortOrder",
  "ref",
  "const",
  "contains",
  "schema",
])

/** A plugin's assertion function `(value, options, ctx)`; Redocly passes the whole context as the third argument. */
export type CustomFunction = (value: unknown, options: unknown, ctx: AssertionFnContext) => unknown

const isResult = (value: unknown): value is AssertResult => isPlainObject(value)

/** Redocly's `buildAssertCustomFunction`: the plugin function called with Redocly's arguments. */
export const buildAssertCustomFunction =
  (fn: CustomFunction): AssertionFn =>
  (value, options, ctx) => {
    const returned = Reflect.apply(fn, null, [value, options, ctx])
    return Array.isArray(returned) ? returned.filter(isResult) : []
  }
