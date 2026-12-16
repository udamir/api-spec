// What a string needs to be written as a YAML scalar on one row: plain, quoted, or double-quoted with escapes. One
// pass over its UTF-16 code units with a table for ASCII, no regular expression and no allocation unless the string
// starts like a number or a reserved word, where the readers' own patterns decide (`./typed-plain.ts`).

import { at } from "./at.ts"
import { typed } from "./typed-plain.ts"

/** The string can be written plain on one row and every YAML 1.1 and 1.2 reader reads it back as the same string. */
export const PLAIN = 0
/** It needs quotes (single or double). */
export const QUOTE = 1
/** It needs double quotes with escapes: a character plain, single-quoted and block scalars must not carry. */
export const ESCAPE = 2
/** It has a line break: a multi-line string (`./multiline.ts`). */
export const MULTILINE = 3

const LF = 0x0a
const SPACE_BIT = 1
const COLON_BIT = 2
const HASH_BIT = 4
const ESCAPE_BIT = 8
/** Cannot start a plain scalar: an indicator, a space or a tab. */
const FIRST_BIT = 16
/** `-`, `?` and `:`: start a plain scalar only when a character other than a space or a tab follows. */
const DASH_BIT = 32
/** Starts a string that a reader may type as a number, a date, a boolean or null. */
const TYPED_BIT = 64

const TABLE = ((): Uint8Array => {
  const table = new Uint8Array(128)
  for (let c = 0; c < 0x20; c++) table[c] = ESCAPE_BIT
  table[0x7f] = ESCAPE_BIT
  table[0x09] = SPACE_BIT | FIRST_BIT
  table[0x20] = SPACE_BIT | FIRST_BIT
  table[0x3a] = COLON_BIT | DASH_BIT
  table[0x23] = HASH_BIT | FIRST_BIT
  for (const c of ",[]{}&*!|>'\"%@`") table[c.charCodeAt(0)] = FIRST_BIT
  table[0x2d] = DASH_BIT | TYPED_BIT
  table[0x3f] = DASH_BIT
  for (const c of "0123456789+.eEyYnNtTfFoO~<") table[c.charCodeAt(0)] = TYPED_BIT
  return table
})()

const isBlank = (c: number): boolean => c === 0x20 || c === 0x09

/** The bits that make a character worth a look inside a string. */
const INSIDE = SPACE_BIT | COLON_BIT | HASH_BIT | ESCAPE_BIT
/** `scan`'s step result for a surrogate pair: skip the low surrogate. */
const PAIR = -1

/** A blank first or last keeps a string from being plain; `:` before a blank or at the end, `#` after a blank. */
const punctuation = (s: string, i: number, bits: number): number => {
  if ((bits & SPACE_BIT) !== 0) return i === 0 || i === s.length - 1 ? QUOTE : PLAIN
  if ((bits & COLON_BIT) !== 0) return i === s.length - 1 || isBlank(s.charCodeAt(i + 1)) ? QUOTE : PLAIN
  return i > 0 && isBlank(s.charCodeAt(i - 1)) ? QUOTE : PLAIN
}

/** The reason to quote at the ASCII character `c` at `i`, or PLAIN. */
const ascii = (s: string, i: number, c: number): number => {
  const bits = at(TABLE, c)
  if ((bits & INSIDE) === 0) return PLAIN
  if (c === LF) return MULTILINE
  return (bits & ESCAPE_BIT) !== 0 ? ESCAPE : punctuation(s, i, bits)
}

/**
 * Whether the code unit `c` above ASCII and outside the surrogates is escaped: U+0080…U+00A0 (C1 controls, NBSP), the
 * line and paragraph separators, the BOM and the noncharacters U+FFFE and U+FFFF (not printable in YAML 1.2).
 */
const escapedWide = (c: number): boolean => c <= 0xa0 || c === 0x2028 || c === 0x2029 || c === 0xfeff || c >= 0xfffe

/**
 * The reason at a code unit above ASCII: the characters of `escapedWide` and lone surrogates are escaped (the CLI's
 * rule); a surrogate pair is PAIR.
 */
const wide = (s: string, i: number, c: number): number => {
  if (c < 0xd800 || c > 0xdfff) return escapedWide(c) ? ESCAPE : PLAIN
  const low = s.charCodeAt(i + 1)
  return c <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? PAIR : ESCAPE
}

/**
 * PLAIN, QUOTE or ESCAPE for the characters of `s` (a line break gives MULTILINE at once); the start of the string and
 * the types readers give are not checked here.
 */
export const scan = (s: string): number => {
  let result = PLAIN
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    const reason = c < 0x80 ? ascii(s, i, c) : wide(s, i, c)
    if (reason === MULTILINE) return MULTILINE
    if (reason === PAIR) i++
    else if (reason > result) result = reason
  }
  return result
}

/** Whether the start of `s` keeps it from being plain: an indicator, `- `, `? `, a document marker. */
export const badStart = (s: string): boolean => {
  const bits = TABLE[s.charCodeAt(0)] ?? 0
  if ((bits & FIRST_BIT) !== 0) return true
  if ((bits & DASH_BIT) === 0) return s.startsWith("...")
  return s.length === 1 || isBlank(s.charCodeAt(1)) || s.startsWith("---")
}

/** Whether a reader may type `s`, written plain, as something other than this string. */
export const mayType = (s: string): boolean => ((TABLE[s.charCodeAt(0)] ?? 0) & TYPED_BIT) !== 0 && typed(s)

/**
 * The common plain string, tested by the regular expression engine (faster than a loop over the characters): ASCII
 * without controls, `:` and `#`, not starting with an indicator, a space, `-` or `?`. A trailing space is checked
 * apart; the rest goes through `scan`.
 */
// oxlint-disable-next-line no-control-regex -- the control characters are what it excludes
const SIMPLE = /^[^\0-\x20\x7f-\uffff,[\]{}#&*!|>'"%@`:?-][^\0-\x1f\x7f-\uffff:#]*$/

/**
 * What a one-row scalar of `s` needs: PLAIN, QUOTE, ESCAPE, or MULTILINE for a string with a line break. Plain means
 * that YAML 1.2 core and YAML 1.1 readers all read it back as this string.
 */
export const classify = (s: string): number => {
  if (s.length === 0) return QUOTE
  if (SIMPLE.test(s) && s.charCodeAt(s.length - 1) !== 0x20) return mayType(s) || s.startsWith("...") ? QUOTE : PLAIN
  const found = scan(s)
  if (found !== PLAIN) return found
  return badStart(s) || mayType(s) ? QUOTE : PLAIN
}
