// ASCII character classes of the string formats, as lookup tables indexed by UTF-16 code unit (below 128), and the
// small scanners the format checkers share. Every scanner reads code units with `charCodeAt` and never backtracks.

const LOWER = "abcdefghijklmnopqrstuvwxyz"
const ALPHA_CHARS = LOWER + LOWER.toUpperCase()
const DIGIT_CHARS = "0123456789"
const ALNUM_CHARS = ALPHA_CHARS + DIGIT_CHARS
/** RFC 3986 `unreserved` and `sub-delims`. */
const UNRESERVED = `${ALNUM_CHARS}-._~`
const SUB_DELIMS = "!$&'()*+,;="

/** A table of the given ASCII characters. */
export const charTable = (chars: string): Uint8Array => {
  const table = new Uint8Array(128)
  for (let i = 0; i < chars.length; i++) table[chars.charCodeAt(i)] = 1
  return table
}

export const ALPHA = charTable(ALPHA_CHARS)
export const ALNUM = charTable(ALNUM_CHARS)
export const HEX = charTable(`${DIGIT_CHARS}abcdefABCDEF`)
/** RFC 3986 scheme characters after the first letter. */
export const SCHEME = charTable(`${ALNUM_CHARS}+-.`)
/** RFC 3986 `userinfo` and the `IPvFuture` address characters (without percent-encoding). */
export const USERINFO = charTable(`${UNRESERVED}${SUB_DELIMS}:`)
/** RFC 3986 `pchar` and "/" (a path), without percent-encoding. */
export const PATH = charTable(`${UNRESERVED}${SUB_DELIMS}:@/`)
/** The path characters of a URI reference, which also allows the double quote. */
export const PATH_REF = charTable(`${UNRESERVED}${SUB_DELIMS}:@/"`)
/** RFC 3986 query and fragment characters, without percent-encoding. */
export const QUERY = charTable(`${UNRESERVED}${SUB_DELIMS}:@/?`)
/** The query and fragment characters of a URI reference, which also allows the double quote. */
export const QUERY_REF = charTable(`${UNRESERVED}${SUB_DELIMS}:@/?"`)

export const isDigit = (c: number): boolean => c >= 48 && c <= 57

/** True when `c` is in `table` (an ASCII table). */
export const inTable = (table: Uint8Array, c: number): boolean => c < 128 && table[c] === 1

/** True when the code unit at `i` and the next one are hexadecimal digits. */
export const hexPair = (s: string, i: number): boolean =>
  inTable(HEX, s.charCodeAt(i)) && inTable(HEX, s.charCodeAt(i + 1))

/** The index after the run of `table` characters and percent-encoded octets from `from`, or -1 at a bad `%`. */
export const scanEncoded = (s: string, from: number, to: number, table: Uint8Array): number => {
  let i = from
  while (i < to) {
    const c = s.charCodeAt(i)
    if (inTable(table, c)) i++
    else if (c !== 37) return i
    else if (i + 3 <= to && hexPair(s, i + 1)) i += 3
    else return -1
  }
  return i
}

/** True when `s[from, to)` is only `table` characters and percent-encoded octets. */
export const allEncoded = (s: string, from: number, to: number, table: Uint8Array): boolean =>
  scanEncoded(s, from, to, table) === to

/** The index after the run of ASCII digits from `from`. */
export const scanDigits = (s: string, from: number, to: number): number => {
  let i = from
  while (i < to && isDigit(s.charCodeAt(i))) i++
  return i
}

/** The index after the run of `table` characters from `from`. */
export const scanTable = (s: string, from: number, to: number, table: Uint8Array): number => {
  let i = from
  while (i < to && inTable(table, s.charCodeAt(i))) i++
  return i
}

/** The value of the ASCII digits `s[from, to)` (at most a few digits). */
export const digitsValue = (s: string, from: number, to: number): number => {
  let value = 0
  for (let i = from; i < to; i++) value = value * 10 + s.charCodeAt(i) - 48
  return value
}

/** The white space and line terminators above U+007F. */
const WIDE_SPACES: ReadonlySet<number> = new Set([
  0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029,
  0x202f, 0x205f, 0x3000, 0xfeff,
])

/** ECMAScript white space and line terminators (the `\s` class). */
export const isSpace = (c: number): boolean => (c < 128 ? c === 32 || (c >= 9 && c <= 13) : WIDE_SPACES.has(c))
