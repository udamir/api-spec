// UUIDs, JSON pointers, base64 and regular expressions.
//
// - uuid: RFC 4122 `8-4-4-4-12` hexadecimal digits in any case, optionally after `urn:uuid:` in any case.
// - json-pointer: RFC 6901, empty or `/`-prefixed reference tokens where `~` is only `~0` or `~1`.
// - json-pointer-uri-fragment: `#` and a JSON pointer whose tokens are URI fragment characters (ASCII letters,
//   digits, `_-.!$&'()*+,;:=@`, percent-encoded octets) with `~0`/`~1`.
// - relative-json-pointer: a non-negative integer without leading zeros, then `#` or a JSON pointer.
// - byte: base64 (RFC 4648, `+/` alphabet, padded to a multiple of four); the value passes when one of its lines
//   (split at `\n`, `\r`, U+2028, U+2029) does, an empty line included.
// - regex: an ECMAScript regular expression without the `\Z` anchor (a `\Z` not after a backslash).

import { charTable, HEX, hexPair, inTable, scanDigits, scanTable } from "./format-chars.ts"

/** True when `s[from, to)` is hexadecimal digits. */
const hexRun = (s: string, from: number, to: number): boolean => {
  for (let i = from; i < to; i++) if (!inTable(HEX, s.charCodeAt(i))) return false
  return true
}

/** True when the UUID at `f` has its dashes and hexadecimal digits elsewhere. */
const uuidAt = (s: string, f: number): boolean =>
  s.charCodeAt(f + 8) === 45 &&
  s.charCodeAt(f + 13) === 45 &&
  s.charCodeAt(f + 18) === 45 &&
  s.charCodeAt(f + 23) === 45 &&
  hexRun(s, f, f + 8) &&
  hexRun(s, f + 9, f + 13) &&
  hexRun(s, f + 14, f + 18) &&
  hexRun(s, f + 19, f + 23) &&
  hexRun(s, f + 24, f + 36)

export const uuid = (str: string): boolean => {
  if (str.length === 36) return uuidAt(str, 0)
  return str.length === 45 && str.slice(0, 9).toLowerCase() === "urn:uuid:" && uuidAt(str, 9)
}

/** True when every `~` of `s[from, end)` is followed by `0` or `1` and the text starts with `/` (or is empty). */
const pointerAt = (s: string, from: number): boolean => {
  if (from < s.length && s.charCodeAt(from) !== 47) return false
  for (let i = s.indexOf("~", from); i >= 0; i = s.indexOf("~", i + 1)) {
    const next = s.charCodeAt(i + 1)
    if (next !== 48 && next !== 49) return false
  }
  return true
}

export const jsonPointer = (str: string): boolean => pointerAt(str, 0)

const FRAGMENT = charTable("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.!$&'()*+,;:=@/")

/** The index after the fragment pointer character at `i` (`~0`, `~1` and `%XX` included), or -1. */
const fragmentStep = (s: string, i: number): number => {
  const c = s.charCodeAt(i)
  if (inTable(FRAGMENT, c)) return i + 1
  if (c === 126) {
    const next = s.charCodeAt(i + 1)
    return next === 48 || next === 49 ? i + 2 : -1
  }
  return c === 37 && i + 2 < s.length && hexPair(s, i + 1) ? i + 3 : -1
}

export const jsonPointerUriFragment = (str: string): boolean => {
  if (str.charCodeAt(0) !== 35 || (str.length > 1 && str.charCodeAt(1) !== 47)) return false
  let i = 1
  while (i < str.length) {
    i = fragmentStep(str, i)
    if (i < 0) return false
  }
  return true
}

export const relativeJsonPointer = (str: string): boolean => {
  const digits = scanDigits(str, 0, str.length)
  if (digits === 0 || (digits > 1 && str.charCodeAt(0) === 48)) return false
  if (str.charCodeAt(digits) === 35) return digits + 1 === str.length
  return pointerAt(str, digits)
}

const BASE64 = charTable("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")

/** True when `s[from, to)` is padded base64: groups of four, the last one `xx==` or `xxx=`. */
const base64 = (s: string, from: number, to: number): boolean => {
  if ((to - from) % 4 !== 0) return false
  let end = to
  if (to > from && s.charCodeAt(to - 1) === 61) end = s.charCodeAt(to - 2) === 61 ? to - 2 : to - 1
  return scanTable(s, from, end, BASE64) === end
}

const isLineBreak = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029

export const byte = (str: string): boolean => {
  if (base64(str, 0, str.length)) return true
  let start = 0
  for (let i = 0; i <= str.length; i++) {
    if (i < str.length && !isLineBreak(str.charCodeAt(i))) continue
    if (base64(str, start, i)) return true
    start = i + 1
  }
  return false
}

/** True when `s` has a `\Z` whose backslash follows a character other than a backslash. */
const hasZAnchor = (s: string): boolean => {
  for (let i = s.indexOf("\\Z", 1); i > 0; i = s.indexOf("\\Z", i + 1)) if (s.charCodeAt(i - 1) !== 92) return true
  return false
}

export const regex = (str: string): boolean => {
  if (hasZAnchor(str)) return false
  try {
    // oxlint-disable-next-line no-new -- compiling is the check
    new RegExp(str)
    return true
  } catch {
    return false
  }
}
