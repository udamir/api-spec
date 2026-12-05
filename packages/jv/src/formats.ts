// Format checkers equal to ajv-formats 2.1.1 "full" mode, as Spectral registers them (`addFormats(ajv)`), plus the
// `formatMaximum`/`formatMinimum`/`formatExclusiveMaximum`/`formatExclusiveMinimum` comparisons. A checker applies
// to one JSON type, as in Ajv: number formats (int32, int64, float, double) only to numbers, the rest to strings.

import { itemAt } from "@fast-lint/core"
import * as P from "./format-patterns.ts"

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

const isLeapYear = (year: number): boolean => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
const DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

export const date = (str: string): boolean => {
  const m = P.DATE.exec(str)
  if (m === null) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const max = month === 2 && isLeapYear(year) ? 29 : (DAYS[month] ?? 0)
  return month >= 1 && month <= 12 && day >= 1 && day <= max
}

export const time = (str: string, withTimeZone: boolean): boolean => {
  const m = P.TIME.exec(str)
  if (m === null) return false
  const hour = Number(m[1])
  const minute = Number(m[2])
  const second = Number(m[3])
  const leap = hour === 23 && minute === 59 && second === 60
  return ((hour <= 23 && minute <= 59 && second <= 59) || leap) && (!withTimeZone || m[5] !== "")
}

const dateTime = (str: string): boolean => {
  const parts = str.split(P.DATE_TIME_SEPARATOR)
  return parts.length === 2 && date(itemAt(parts, 0)) && time(itemAt(parts, 1), true)
}

const order = (a: string, b: string): number => (a > b ? 1 : a < b ? -1 : 0)

export const compareDate = (d1: string | undefined, d2: string | undefined): number | undefined =>
  d1 === undefined || d2 === undefined || d1 === "" || d2 === "" ? undefined : order(d1, d2)

const timeKey = (m: RegExpExecArray): string => m.slice(1, 5).join("")

export const compareTime = (t1: string | undefined, t2: string | undefined): number | undefined => {
  if (t1 === undefined || t2 === undefined || t1 === "" || t2 === "") return undefined
  const a1 = P.TIME.exec(t1)
  const a2 = P.TIME.exec(t2)
  if (a1 === null || a2 === null) return undefined
  return order(timeKey(a1), timeKey(a2))
}

export const compareDateTime = (dt1: string, dt2: string): number | undefined => {
  if (dt1 === "" || dt2 === "") return undefined
  const [d1, t1] = dt1.split(P.DATE_TIME_SEPARATOR)
  const [d2, t2] = dt2.split(P.DATE_TIME_SEPARATOR)
  const res = compareDate(d1, d2)
  if (res === undefined) return undefined
  return res === 0 ? compareTime(t1, t2) : res
}

const uri = (str: string): boolean => P.NOT_URI_FRAGMENT.test(str) && P.URI.test(str)

const byte = (str: string): boolean => {
  P.BYTE.lastIndex = 0
  return P.BYTE.test(str)
}

const regex = (str: string): boolean => {
  if (P.Z_ANCHOR.test(str)) return false
  try {
    // oxlint-disable-next-line no-new -- compiling is the check
    new RegExp(str)
    return true
  } catch {
    return false
  }
}

const int32 = (value: number): boolean => Number.isInteger(value) && value <= 2 ** 31 - 1 && value >= -(2 ** 31)
const int64 = (value: number): boolean => Number.isInteger(value)
const anyNumber = (): boolean => true

const re =
  (pattern: RegExp) =>
  (value: string): boolean =>
    pattern.test(value)

type Entry = readonly [string, (value: string) => boolean, FormatChecker["compare"]]

const STRING_ENTRIES: readonly Entry[] = [
  ["date", date, compareDate],
  ["time", (s: string) => time(s, false), compareTime],
  ["date-time", dateTime, compareDateTime],
  ["duration", re(P.DURATION), null],
  ["uri", uri, null],
  ["uri-reference", re(P.URI_REFERENCE), null],
  ["uri-template", re(P.URI_TEMPLATE), null],
  ["url", re(P.URL), null],
  ["email", re(P.EMAIL), null],
  ["hostname", re(P.HOSTNAME), null],
  ["ipv4", re(P.IPV4), null],
  ["ipv6", re(P.IPV6), null],
  ["regex", regex, null],
  ["uuid", re(P.UUID), null],
  ["json-pointer", re(P.JSON_POINTER), null],
  ["json-pointer-uri-fragment", re(P.JSON_POINTER_URI_FRAGMENT), null],
  ["relative-json-pointer", re(P.RELATIVE_JSON_POINTER), null],
  ["byte", byte, null],
]

const NUMBER_ENTRIES: readonly (readonly [string, (value: number) => boolean])[] = [
  ["int32", int32],
  ["int64", int64],
  ["float", anyNumber],
  ["double", anyNumber],
]

/** Formats Ajv accepts without checking (`true` in ajv-formats). */
export const UNCHECKED_FORMATS: ReadonlySet<string> = new Set(["password", "binary"])

/** String formats by name; unknown formats are absent (Ajv ignores them with `strict: false`). */
export const STRING_FORMATS: ReadonlyMap<string, FormatChecker> = new Map(
  STRING_ENTRIES.map(([name, check, compare]) => [name, new FormatChecker(name, check, compare)]),
)

/** Number formats by name (Ajv checks them for numbers only). */
export const NUMBER_FORMATS: ReadonlyMap<string, FormatChecker<number>> = new Map(
  NUMBER_ENTRIES.map(([name, check]) => [name, new FormatChecker<number>(name, check, null)]),
)

/** The names of every format ajv-formats defines, in its order. */
export const FORMAT_NAMES: readonly string[] = [
  ...STRING_ENTRIES.map((e) => e[0]),
  ...NUMBER_ENTRIES.map((e) => e[0]),
  ...UNCHECKED_FORMATS,
]
