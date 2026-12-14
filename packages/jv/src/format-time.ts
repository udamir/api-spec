// RFC 3339 dates, times, date-times and durations, and their order for the `format*imum` keywords.
//
// - date: `YYYY-MM-DD`, ASCII digits, a real day of the month (29 February only in leap years of the Gregorian
//   calendar).
// - time: `hh:mm:ss`, an optional fraction (`.` and one or more digits) and an optional time zone (`Z` or `z`,
//   or `+`/`-` with two digits, optionally followed by two more, optionally after a `:`; the zone's digits are not
//   range-checked); hours 00-23, minutes 00-59, seconds 00-59, and 23:59:60 as a leap second.
// - date-time: a date, one separator (`T`, `t` or a white-space character) and a time.
// - duration: `P` with `nW`, or with years, months, days in that order, then optionally `T` with hours, minutes,
//   seconds in that order (at least one), at least one part in all; integer amounts, upper-case letters only.
// - order: dates compare as strings; times compare by hour, minute, second and fraction as written (the time zone is
//   ignored); date-times compare by date, then by time. Values that cannot be read are not ordered (`undefined`).

import { digitsValue, isDigit, isSpace, scanDigits } from "./format-chars.ts"

const DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const isLeapYear = (year: number): boolean => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

const digitsAt = (s: string, at: number, count: number): boolean => {
  for (let i = at; i < at + count; i++) if (!isDigit(s.charCodeAt(i))) return false
  return true
}

/** True when `s[at, at + 10)` is a valid `YYYY-MM-DD` (the caller checks the length). */
const dateAt = (s: string, at: number): boolean => {
  if (!digitsAt(s, at, 4) || s.charCodeAt(at + 4) !== 45 || !digitsAt(s, at + 5, 2)) return false
  if (s.charCodeAt(at + 7) !== 45 || !digitsAt(s, at + 8, 2)) return false
  const month = digitsValue(s, at + 5, at + 7)
  const day = digitsValue(s, at + 8, at + 10)
  const year = digitsValue(s, at, at + 4)
  const max = month === 2 && isLeapYear(year) ? 29 : (DAYS[month] ?? 0)
  return day >= 1 && day <= max
}

export const date = (str: string): boolean => str.length === 10 && dateAt(str, 0)

/** True when the text after a `+`/`-` at `from` is `hh`, `hhmm` or `hh:mm`. */
const offsetAt = (s: string, from: number): boolean => {
  const rest = s.length - from - 3
  if (!digitsAt(s, from + 1, 2) || rest === 0) return rest === 0 && digitsAt(s, from + 1, 2)
  if (rest === 2) return digitsAt(s, from + 3, 2)
  return rest === 3 && s.charCodeAt(from + 3) === 58 && digitsAt(s, from + 4, 2)
}

/** True when the end of `s` from `from` is a time zone: `Z`, `z`, `±hh`, `±hhmm` or `±hh:mm`, or nothing. */
const zoneAt = (s: string, from: number): boolean => {
  if (from === s.length) return true
  const c = s.charCodeAt(from)
  if (c === 90 || c === 122) return from + 1 === s.length
  return (c === 43 || c === 45) && offsetAt(s, from)
}

/**
 * The end of the fraction of the time that starts at `at` and runs to the end of `s` (`hh:mm:ss[.f][zone]`, any
 * two digits), or -1 when it is not one.
 */
const timeSyntax = (s: string, at: number): number => {
  const end = s.length
  if (end - at < 8 || !digitsAt(s, at, 2) || s.charCodeAt(at + 2) !== 58 || !digitsAt(s, at + 3, 2)) return -1
  if (s.charCodeAt(at + 5) !== 58 || !digitsAt(s, at + 6, 2)) return -1
  let i = at + 8
  if (s.charCodeAt(i) === 46) {
    const digits = scanDigits(s, i + 1, end)
    if (digits === i + 1) return -1
    i = digits
  }
  return zoneAt(s, i) ? i : -1
}

/** True when the time from `at` to the end of `s` is valid, with the leap second 23:59:60. */
const timeAt = (s: string, at: number): boolean => {
  if (timeSyntax(s, at) < 0) return false
  const hour = digitsValue(s, at, at + 2)
  const minute = digitsValue(s, at + 3, at + 5)
  const second = digitsValue(s, at + 6, at + 8)
  return (hour <= 23 && minute <= 59 && second <= 59) || (hour === 23 && minute === 59 && second === 60)
}

/** A time; the time zone is optional. */
export const time = (str: string): boolean => timeAt(str, 0)

/** The separator of a date-time: `T`, `t` or white space. */
const isSeparator = (c: number): boolean => c === 84 || c === 116 || isSpace(c)

export const dateTime = (str: string): boolean =>
  str.length > 10 && isSeparator(str.charCodeAt(10)) && dateAt(str, 0) && timeAt(str, 11)

/**
 * The index after the parts (an integer and a unit letter, the units in `units` order) from `from` up to `stop` (a
 * code unit) or the end, or -1.
 */
const durationParts = (s: string, from: number, units: string, stop: number): number => {
  const end = s.length
  let i = from
  let rank = -1
  while (i < end && s.charCodeAt(i) !== stop) {
    const digits = scanDigits(s, i, end)
    if (digits === i || digits === end) return -1
    const next = units.indexOf(s.charAt(digits))
    if (next <= rank) return -1
    rank = next
    i = digits + 1
  }
  return i
}

export const duration = (str: string): boolean => {
  const end = str.length
  if (end < 3 || str.charCodeAt(0) !== 80) return false
  const weeks = scanDigits(str, 1, end)
  if (weeks > 1 && weeks === end - 1 && str.charCodeAt(weeks) === 87) return true
  const days = durationParts(str, 1, "YMD", 84)
  if (days < 0 || days === end) return days === end
  return days + 1 < end && durationParts(str, days + 1, "HMS", -1) === end
}

const order = (a: string, b: string): number => (a > b ? 1 : a < b ? -1 : 0)

export const compareDate = (d1: string | undefined, d2: string | undefined): number | undefined =>
  d1 === undefined || d2 === undefined || d1 === "" || d2 === "" ? undefined : order(d1, d2)

/** Hour, minute, second and fraction as written, or undefined when `t` is not a time. */
const timeKey = (t: string | undefined): string | undefined => {
  if (t === undefined) return undefined
  const end = timeSyntax(t, 0)
  return end < 0 ? undefined : t.slice(0, 2) + t.slice(3, 5) + t.slice(6, end)
}

export const compareTime = (t1: string | undefined, t2: string | undefined): number | undefined => {
  const k1 = timeKey(t1)
  const k2 = timeKey(t2)
  return k1 === undefined || k2 === undefined ? undefined : order(k1, k2)
}

/** The text before the first separator and the text between the first and the second (if any). */
const dateTimeParts = (s: string): readonly [string, string | undefined] => {
  let first = 0
  while (first < s.length && !isSeparator(s.charCodeAt(first))) first++
  if (first === s.length) return [s, undefined]
  let second = first + 1
  while (second < s.length && !isSeparator(s.charCodeAt(second))) second++
  return [s.slice(0, first), s.slice(first + 1, second)]
}

export const compareDateTime = (dt1: string, dt2: string): number | undefined => {
  if (dt1 === "" || dt2 === "") return undefined
  const [d1, t1] = dateTimeParts(dt1)
  const [d2, t2] = dateTimeParts(dt2)
  const res = compareDate(d1, d2)
  if (res === undefined) return undefined
  return res === 0 ? compareTime(t1, t2) : res
}
