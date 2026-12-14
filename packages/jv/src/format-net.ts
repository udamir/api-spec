// Host names, e-mail addresses and IPv6 addresses (the ipv4 format is in format-patterns.ts).
//
// - ipv6: RFC 4291 text form (RFC 3986 `IPv6address`): eight groups of one to four hexadecimal digits, at most one
//   `::` standing for at least one group, the last two groups optionally an IPv4 address whose octets have no leading
//   zeros; no zone index. Inside a URI's brackets the IPv4 octets may have leading zeros (one to three digits).
// - hostname: RFC 1123 labels of letters, digits and hyphens (1-63 characters, no hyphen first or last), separated
//   by dots, with an optional final dot; at most 253 characters besides that dot.
// - email: a local part of RFC 5322 `atext` runs separated by single dots, `@`, and two or more dot-separated labels
//   of letters, digits and hyphens (no hyphen first or last, any length); ASCII only.

import { ALNUM, charTable, HEX, inTable, scanTable } from "./format-chars.ts"

/** True when an octet of `digits` digits (`zero`: the first is 0) and `value` is valid; `strict`: no leading 0. */
const octetOk = (value: number, digits: number, zero: boolean, strict: boolean): boolean =>
  digits > 0 && value <= 255 && !(strict && zero && digits > 1)

/** True when `s[from, to)` is a dotted IPv4 address: four octets of one to three digits up to 255. */
export const ipv4At = (s: string, from: number, to: number, strict: boolean): boolean => {
  let parts = 0
  let value = 0
  let digits = 0
  let zero = false
  for (let i = from; i < to; i++) {
    const c = s.charCodeAt(i)
    if (c === 46) {
      if (parts === 3 || !octetOk(value, digits, zero, strict)) return false
      parts++
      value = 0
      digits = 0
    } else if (c >= 48 && c <= 57 && digits < 3) {
      if (digits === 0) zero = c === 48
      value = value * 10 + c - 48
      digits++
    } else return false
  }
  return parts === 3 && octetOk(value, digits, zero, strict)
}

/** True when `s[from, to)` is an IPv4 address allowed as the end of an IPv6 address (`mode` 0: none). */
const ipv6Tail = (s: string, from: number, to: number, mode: number): boolean =>
  mode !== 0 && ipv4At(s, from, to, mode === 2)

/**
 * The number of 16-bit groups in `s[from, to)`, groups of one to four hexadecimal digits separated by single colons,
 * the last two optionally an IPv4 address (`mode` 0: not allowed, 1: leading zeros allowed, 2: not), or -1.
 */
const groupsIn = (s: string, from: number, to: number, mode: number): number => {
  let i = from
  let groups = 0
  for (;;) {
    const end = scanTable(s, i, to, HEX)
    if (end < to && s.charCodeAt(end) === 46) return ipv6Tail(s, i, to, mode) ? groups + 2 : -1
    if (end === i || end - i > 4) return -1
    groups++
    if (end === to) return groups
    if (s.charCodeAt(end) !== 58) return -1
    i = end + 1
  }
}

/** True when `s[from, to)` is an IPv6 address; `strict`: no leading zeros in a final IPv4 address. */
export const ipv6At = (s: string, from: number, to: number, strict: boolean): boolean => {
  const mode = strict ? 2 : 1
  const double = s.indexOf("::", from)
  if (double < 0 || double + 1 >= to) return groupsIn(s, from, to, mode) === 8
  const before = double === from ? 0 : groupsIn(s, from, double, 0)
  const after = double + 2 === to ? 0 : groupsIn(s, double + 2, to, mode)
  return before >= 0 && after >= 0 && before + after <= 7
}

export const ipv6 = (str: string): boolean => str.length > 1 && ipv6At(str, 0, str.length, true)

const LABEL = charTable("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-")

/** The end of the hostname label at `i`: letters, digits, hyphens, no hyphen first or last; -1 when empty. */
const labelEnd = (s: string, i: number, to: number): number => {
  if (!inTable(ALNUM, s.charCodeAt(i))) return -1
  const end = scanTable(s, i, to, LABEL)
  return s.charCodeAt(end - 1) === 45 ? -1 : end
}

export const hostname = (str: string): boolean => {
  const n = str.length
  const end = n > 1 && str.charCodeAt(n - 1) === 46 ? n - 1 : n
  if (end === 0 || end > 253) return false
  let i = 0
  for (;;) {
    const label = labelEnd(str, i, end)
    if (label < 0 || label - i > 63) return false
    if (label === end) return true
    if (str.charCodeAt(label) !== 46) return false
    i = label + 1
  }
}

/**
 * An e-mail address: `atext` runs joined by single dots, `@`, then two or more labels of letters and digits with inner
 * runs of hyphens, joined by single dots. Linear: every run is bounded by a character it cannot hold.
 */
const EMAIL =
  /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*@(?:[a-z\d]+(?:-+[a-z\d]+)*\.)+[a-z\d]+(?:-+[a-z\d]+)*$/i

export const email = (str: string): boolean => EMAIL.test(str)
