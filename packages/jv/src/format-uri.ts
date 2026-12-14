// URIs, URI references, URI templates and web URLs.
//
// - uri: RFC 3986 `URI` (a scheme, `:`, a non-empty hierarchical part, an optional query and fragment), where a path
//   segment may be empty (so `a:////` is a URI) and an IPv4 address inside an IPv6 literal may have leading zeros.
// - uri-reference: a URI or a relative reference with the same rules, except that the first segment of a relative
//   path may hold a `:`, the path may be empty, and a path, query or fragment may hold `"`.
// - uri-template: RFC 6570 literals (no controls, space, `"'<>\^\`{|}`; `%` only percent-encoded) and expressions
//   `{` [operator] varspec *( `,` varspec ) `}` with variable names of letters, digits, `_` and percent-encoded
//   octets, a prefix (`:1` to `:9999`) or `*`.
// - url: `http`, `https` or `ftp`, `://`, an optional user part (non-space characters and `@`), a public dotted IPv4
//   host (first octet 1-223 except 10 and 127, last octet 1-254, not 169.254, 192.168 or 172.16-31) or a host name
//   of labels with single inner hyphens and a top-level domain of two or more letters (non-ASCII characters up to
//   U+FFFF count as letters), an optional port of 2-5 digits, an optional path from `/` without white space.

import {
  ALPHA,
  allEncoded,
  charTable,
  digitsValue,
  HEX,
  hexPair,
  inTable,
  isSpace,
  PATH,
  PATH_REF,
  QUERY,
  QUERY_REF,
  scanDigits,
  scanTable,
  SCHEME,
  USERINFO,
} from "./format-chars.ts"
import { ipv6At } from "./format-net.ts"

/** The index of the `:` after a scheme that starts `s` before `end`, or -1. */
const schemeEnd = (s: string, end: number): number => {
  if (!inTable(ALPHA, s.charCodeAt(0))) return -1
  const i = scanTable(s, 1, end, SCHEME)
  return i < end && s.charCodeAt(i) === 58 ? i : -1
}

/** True when `s[from, to)` is an IP literal (inside the brackets): an IPv6 address or `IPvFuture`. */
const ipLiteral = (s: string, from: number, to: number): boolean => {
  const c = s.charCodeAt(from)
  if (c !== 118 && c !== 86) return ipv6At(s, from, to, false)
  const dot = scanTable(s, from + 1, to, HEX)
  return dot > from + 1 && s.charCodeAt(dot) === 46 && dot + 1 < to && scanTable(s, dot + 1, to, USERINFO) === to
}

/** True when `s[start, close]` is [userinfo `@`] `[` IP literal `]` with the `[` at `open`. */
const bracketHost = (s: string, start: number, open: number, close: number): boolean => {
  if (open > start && (s.charCodeAt(open - 1) !== 64 || !allEncoded(s, start, open - 1, USERINFO))) return false
  return ipLiteral(s, open + 1, close)
}

/** True when `s[from, to)` is empty or `:` and digits. */
const portUntil = (s: string, from: number, to: number): boolean =>
  from === to || (s.charCodeAt(from) === 58 && scanDigits(s, from + 1, to) === to)

/** True when `s[from, end)` is `//` (or `/`) [userinfo `@`] `[` IP literal `]` [`:` port] path-abempty. */
const bracketAuthority = (s: string, from: number, end: number, path: Uint8Array): boolean => {
  if (s.charCodeAt(from) !== 47) return false
  const start = s.charCodeAt(from + 1) === 47 ? from + 2 : from + 1
  const next = s.indexOf("/", start)
  const slash = next < 0 || next > end ? end : next
  const open = s.indexOf("[", start)
  const close = open < 0 ? -1 : s.indexOf("]", open)
  if (close < 0 || close >= slash || !bracketHost(s, start, open, close)) return false
  return portUntil(s, close + 1, slash) && allEncoded(s, slash, end, path)
}

/** The end of the hierarchical part (before the query and fragment), or -1 when they are not valid. */
const hierEnd = (s: string, query: Uint8Array): number => {
  const hash = s.indexOf("#")
  const end = hash < 0 ? s.length : hash
  if (hash >= 0 && !allEncoded(s, hash + 1, s.length, query)) return -1
  const mark = s.indexOf("?")
  if (mark < 0 || mark > end) return end
  return allEncoded(s, mark + 1, end, query) ? mark : -1
}

export const uri = (str: string): boolean => {
  const end = hierEnd(str, QUERY)
  if (end < 0) return false
  const colon = schemeEnd(str, end)
  if (colon < 0 || colon + 1 === end) return false
  return allEncoded(str, colon + 1, end, PATH) || bracketAuthority(str, colon + 1, end, PATH)
}

export const uriReference = (str: string): boolean => {
  const end = hierEnd(str, QUERY_REF)
  if (end < 0) return false
  if (allEncoded(str, 0, end, PATH_REF) || bracketAuthority(str, 0, end, PATH_REF)) return true
  const colon = schemeEnd(str, end)
  return colon >= 0 && bracketAuthority(str, colon + 1, end, PATH_REF)
}

/** 1 for the code units of a template literal: not controls, space, `"'<>\^\`{|}` or `%` (which must be encoded). */
const LITERAL = new Uint8Array(65536).fill(1, 33)
for (const c of "\"'<>\\^`{|}%") LITERAL[c.charCodeAt(0)] = 0
const OPERATOR = charTable("+#./;?&=,!@|")
const VARCHAR = charTable("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_")

/** The index after the variable name at `i` (letters, digits, `_`, percent-encoded octets), or `i`. */
const varnameEnd = (s: string, i: number): number => {
  let at = i
  while (at < s.length) {
    const c = s.charCodeAt(at)
    if (inTable(VARCHAR, c)) at++
    else if (c === 37 && at + 2 < s.length && hexPair(s, at + 1)) at += 3
    else break
  }
  return at
}

/** The index after a variable name and its modifier at `i`, or -1. */
const varspec = (s: string, i: number): number => {
  const at = varnameEnd(s, i)
  if (at === i) return -1
  const c = s.charCodeAt(at)
  if (c === 42) return at + 1
  if (c !== 58) return at
  const first = s.charCodeAt(at + 1)
  if (first < 49 || first > 57) return -1
  const digits = scanDigits(s, at + 1, s.length)
  return digits - at - 1 <= 4 ? digits : -1
}

/** The index after the expression whose `{` is before `i`, or -1. */
const expression = (s: string, i: number): number => {
  let at = inTable(OPERATOR, s.charCodeAt(i)) ? i + 1 : i
  for (;;) {
    at = varspec(s, at)
    if (at < 0) return -1
    const c = s.charCodeAt(at)
    if (c === 125) return at + 1
    if (c !== 44) return -1
    at++
  }
}

/** The index after the run of template literal characters (not `{` or `%`) from `i`. */
const literalEnd = (s: string, i: number): number => {
  let at = i
  while (at < s.length && LITERAL[s.charCodeAt(at)] === 1) at++
  return at
}

export const uriTemplate = (str: string): boolean => {
  const n = str.length
  let i = literalEnd(str, 0)
  while (i < n) {
    const c = str.charCodeAt(i)
    if (c === 123) i = expression(str, i + 1)
    else if (c === 37 && i + 2 < n && hexPair(str, i + 1)) i += 3
    else return false
    if (i < 0) return false
    i = literalEnd(str, i)
  }
  return true
}

/** True when the code unit `c` at `i` is in U+00A1-U+FFFF and not the first half of a surrogate pair. */
const isWide = (s: string, i: number, c: number): boolean => {
  if (c < 0xa1) return false
  if (c < 0xd800 || c > 0xdbff || i + 1 === s.length) return true
  const next = s.charCodeAt(i + 1)
  return next < 0xdc00 || next > 0xdfff
}

/** ASCII letters and digits (1), letters (2), `-` (4), `.` (8) and digits (16) of a URL host. */
const HOST = new Uint8Array(128)
for (let c = 48; c <= 57; c++) HOST[c] = 1 | 16
for (let c = 65; c <= 90; c++) HOST[c] = HOST[c + 32] = 1 | 2
HOST[45] = 4
HOST[46] = 8

/** The class bits of the host character at `i` (wide characters count as letters), or 0. */
const hostBits = (s: string, i: number): number => {
  const c = s.charCodeAt(i)
  /* v8 ignore next -- the table has an entry for every code unit below 128 */
  if (c < 128) return HOST[c] ?? 0
  return isWide(s, i, c) ? 3 : 0
}

/**
 * True when `s[from, to)` is a host name of a URL: labels of letters and digits with single inner hyphens, separated
 * by dots, the last one (two or more letters) after at least one dot.
 */
const urlHostName = (s: string, from: number, to: number): boolean => {
  let dot = -1
  let prev = 8
  let letters = true
  for (let i = from; i < to; i++) {
    const bits = hostBits(s, i)
    if (bits & 12 && prev & 12) return false
    if (bits === 8) {
      dot = i
      letters = true
    } else if (!(bits & 2)) letters = false
    prev = bits
  }
  return dot > from && !(prev & 12) && letters && to - dot > 2
}

/** True when the octets are not a private, loopback or link-local network address. */
const publicAddress = (first: number, second: number): boolean =>
  first !== 10 &&
  first !== 127 &&
  !(first === 169 && second === 254) &&
  !(first === 192 && second === 168) &&
  !(first === 172 && second >= 16 && second <= 31)

/**
 * The value of octet `part` of a URL address, `s[from, to)`, or -1 when it is not valid: 1-223 first, 1-254 last, up
 * to 255 between; one to three digits, a leading zero only in a two-digit middle octet.
 */
const urlOctet = (s: string, from: number, to: number, part: number): number => {
  const digits = to - from
  if (digits === 0 || digits > 3 || part > 3) return -1
  const value = digitsValue(s, from, to)
  const zero = s.charCodeAt(from) === 48
  const middle = value <= 255 && !(zero && digits === 3)
  const ok = part === 0 ? edgeOctet(value, zero, 223) : part === 3 ? edgeOctet(value, zero, 254) : middle
  return ok ? value : -1
}

/** A first or last octet: no leading zero, 1 to `max`. */
const edgeOctet = (value: number, zero: boolean, max: number): boolean => !zero && value >= 1 && value <= max

/** True when `s[from, to)` (digits and dots) is a public IPv4 host of a URL. */
const urlAddress = (s: string, from: number, to: number): boolean => {
  let part = 0
  let start = from
  let first = 0
  for (let i = from; i <= to; i++) {
    if (i < to && s.charCodeAt(i) !== 46) continue
    const value = urlOctet(s, start, i, part)
    if (value < 0 || (part === 1 && !publicAddress(first, value))) return false
    first = part === 0 ? value : first
    part++
    start = i + 1
  }
  return part === 4
}

/** The end of the host of a URL at `from` (ASCII letters, digits, `.`, `-`, U+00A1-U+FFFF), negated when the host
 * is only digits and dots. */
const hostEnd = (s: string, from: number): number => {
  let end = from
  let dotted = true
  while (end < s.length) {
    const bits = hostBits(s, end)
    if (bits === 0) break
    if (!(bits & 24)) dotted = false
    end++
  }
  return dotted ? -end : end
}

/** The index of the path after the URL host at `from` and its port (the end of `s` when there is none), or -1. */
const urlHost = (s: string, from: number): number => {
  const n = s.length
  const mark = hostEnd(s, from)
  const end = Math.abs(mark)
  if (!(mark <= 0 ? urlAddress(s, from, end) : urlHostName(s, from, end))) return -1
  let path = end
  if (end < n && s.charCodeAt(end) === 58) {
    path = scanDigits(s, end + 1, n)
    if (path - end < 3 || path - end > 6) return -1
  }
  return path === n || s.charCodeAt(path) === 47 ? path : -1
}

/** The index after the last white space of `s` (from `from`), or `from`. */
const afterLastSpace = (s: string, from: number): number => {
  let i = s.length
  while (i > from && !isSpace(s.charCodeAt(i - 1))) i--
  return i
}

/** True when `s[from, to)` holds white space. */
const hasSpace = (s: string, from: number, to: number): boolean => {
  for (let i = from; i < to; i++) if (isSpace(s.charCodeAt(i))) return true
  return false
}

/** True when a user part `s[start, at)` and `@` precede a valid host, port and path (no white space in either). */
const withUser = (s: string, start: number): boolean => {
  let checked = start
  let clean = -1
  for (let at = s.indexOf("@", start + 1); at > 0; at = s.indexOf("@", at + 1)) {
    if (hasSpace(s, checked, at)) return false
    checked = at
    const path = urlHost(s, at + 1)
    if (path < 0) continue
    if (clean < 0) clean = afterLastSpace(s, path)
    if (path >= clean) return true
  }
  return false
}

/** The code unit at `i` in lower case for ASCII letters (and the long s as `s`). */
const lowerAt = (s: string, i: number): number => {
  const c = s.charCodeAt(i)
  return c === 0x17f ? 115 : c | 32
}

/** The length of the `http://`, `https://` or `ftp://` prefix (letters in any case), or 0. */
const urlScheme = (s: string): number => {
  const first = lowerAt(s, 0)
  if (first === 102) return lowerAt(s, 1) === 116 && lowerAt(s, 2) === 112 ? 3 : 0
  if (first !== 104 || lowerAt(s, 1) !== 116 || lowerAt(s, 2) !== 116 || lowerAt(s, 3) !== 112) return 0
  return lowerAt(s, 4) === 115 ? 5 : 4
}

export const url = (str: string): boolean => {
  const scheme = urlScheme(str)
  if (scheme === 0 || !str.startsWith("://", scheme)) return false
  const start = scheme + 3
  const path = urlHost(str, start)
  // The path may not hold white space, nor may a user part; a host may (from U+00A1)
  if (path >= 0 && !hasSpace(str, path, str.length)) return true
  return withUser(str, start)
}
