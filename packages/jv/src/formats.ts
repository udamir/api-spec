// The string and number formats JSON Schema validation checks (as Spectral registers them with Ajv), and the
// `formatMaximum`/`formatMinimum`/`formatExclusiveMaximum`/`formatExclusiveMinimum` comparisons. A checker applies to
// one JSON type, as in Ajv: number formats (int32, int64, float, double) only to numbers, the rest to strings. The
// grammar of each string format is described where it is checked: format-time.ts (date, time, date-time, duration),
// format-uri.ts (uri, uri-reference, uri-template, url), format-net.ts (email, hostname, ipv6), format-text.ts (regex,
// uuid, the JSON pointers, byte) and format-patterns.ts (ipv4, a regular expression).

import { email, hostname, ipv6 } from "./format-net.ts"
import { IPV4 } from "./format-patterns.ts"
import { byte, jsonPointer, jsonPointerUriFragment, regex, relativeJsonPointer, uuid } from "./format-text.ts"
import { compareDate, compareDateTime, compareTime, date, dateTime, duration, time } from "./format-time.ts"
import { uri, uriReference, uriTemplate, url } from "./format-uri.ts"

export { compareDate, compareDateTime, compareTime, date, time }

/** A format of strings; `compare` orders two values for the `format*imum` keywords (date, time, date-time). */
export class FormatChecker<T = string> {
  readonly name: string
  readonly check: (value: T) => boolean
  readonly compare: ((a: string, b: string) => number | undefined) | null
  constructor(name: string, check: (value: T) => boolean, compare: FormatChecker["compare"]) {
    this.name = name
    this.check = check
    this.compare = compare
  }
}

/** One `format*imum` keyword: `compare(data, limit)` must not be `fail`-ing. */
export class FormatLimit {
  readonly keyword: string
  readonly limit: string
  readonly okStr: string
  readonly compare: (a: string, b: string) => number | undefined
  constructor(keyword: string, limit: string, compare: FormatLimit["compare"]) {
    this.keyword = keyword
    this.limit = limit
    this.okStr = LIMIT_OPS.get(keyword) ?? "<="
    this.compare = compare
  }
}

export const LIMIT_OPS: ReadonlyMap<string, string> = new Map([
  ["formatMaximum", "<="],
  ["formatMinimum", ">="],
  ["formatExclusiveMaximum", "<"],
  ["formatExclusiveMinimum", ">"],
])

/** True when `compare(data, limit)` violates the keyword. */
export const limitFails = (limit: FormatLimit, data: string): boolean => {
  const c = limit.compare(data, limit.limit)
  if (c === undefined) return false
  if (limit.okStr === "<=") return c > 0
  if (limit.okStr === ">=") return c < 0
  return limit.okStr === "<" ? c >= 0 : c <= 0
}

const int32 = (value: number): boolean => Number.isInteger(value) && value <= 2 ** 31 - 1 && value >= -(2 ** 31)
const int64 = (value: number): boolean => Number.isInteger(value)
const anyNumber = (): boolean => true
const ipv4 = (value: string): boolean => IPV4.test(value)

type Entry = readonly [string, (value: string) => boolean, FormatChecker["compare"]]

const STRING_ENTRIES: readonly Entry[] = [
  ["date", date, compareDate],
  ["time", time, compareTime],
  ["date-time", dateTime, compareDateTime],
  ["duration", duration, null],
  ["uri", uri, null],
  ["uri-reference", uriReference, null],
  ["uri-template", uriTemplate, null],
  ["url", url, null],
  ["email", email, null],
  ["hostname", hostname, null],
  ["ipv4", ipv4, null],
  ["ipv6", ipv6, null],
  ["regex", regex, null],
  ["uuid", uuid, null],
  ["json-pointer", jsonPointer, null],
  ["json-pointer-uri-fragment", jsonPointerUriFragment, null],
  ["relative-json-pointer", relativeJsonPointer, null],
  ["byte", byte, null],
]

const NUMBER_ENTRIES: readonly (readonly [string, (value: number) => boolean])[] = [
  ["int32", int32],
  ["int64", int64],
  ["float", anyNumber],
  ["double", anyNumber],
]

/** Formats accepted without checking. */
export const UNCHECKED_FORMATS: ReadonlySet<string> = new Set(["password", "binary"])

/** String formats by name; unknown formats are absent (Ajv ignores them with `strict: false`). */
export const STRING_FORMATS: ReadonlyMap<string, FormatChecker> = new Map(
  STRING_ENTRIES.map(([name, check, compare]) => [name, new FormatChecker(name, check, compare)]),
)

/** Number formats by name (Ajv checks them for numbers only). */
export const NUMBER_FORMATS: ReadonlyMap<string, FormatChecker<number>> = new Map(
  NUMBER_ENTRIES.map(([name, check]) => [name, new FormatChecker<number>(name, check, null)]),
)

/** The names of every format, in the order Ajv's format plugin registers them. */
export const FORMAT_NAMES: readonly string[] = [
  ...STRING_ENTRIES.map((e) => e[0]),
  ...NUMBER_ENTRIES.map((e) => e[0]),
  ...UNCHECKED_FORMATS,
]
