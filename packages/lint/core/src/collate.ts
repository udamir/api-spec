// The `en` collation of `Intl.Collator` (ICU's root collation) for strings of printable ASCII, without loading ICU:
// characters compare by their primary weight (punctuation and symbols, digits, then letters, case-insensitively);
// when the primary weights are equal, the first lowercase/uppercase difference decides (lowercase first). With
// `numeric`, a run of digits compares by its value and its leading zeros carry no weight. Other strings go to
// `Intl.Collator`, created on first use (about 5 ms).

/** Printable ASCII in the order of ICU's root collation (case pairs share a primary weight). */
const ORDER =
  String.raw` _-,;:!?.'"()[]{}@*/\&#%` +
  "`" +
  String.raw`^+<=>|~$0123456789` +
  "aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ"

const PRIMARY = new Uint8Array(128)
{
  let rank = 0
  for (const char of ORDER) {
    const code = char.charCodeAt(0)
    const upper = code >= 65 && code <= 90
    if (!upper) rank++
    PRIMARY[code] = upper ? Number(PRIMARY[code + 32]) : rank
  }
}

const DIGITS = Number(PRIMARY[48])

const isUpper = (code: number): boolean => code >= 65 && code <= 90
const isDigit = (code: number): boolean => code >= 48 && code <= 57

const printable = (text: string, from: number): boolean => {
  for (let i = from; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 || code > 126) return false
  }
  return true
}

/** The end of the digit run starting at `start`. */
const runEnd = (text: string, start: number): number => {
  let end = start
  while (end < text.length && isDigit(text.charCodeAt(end))) end++
  return end
}

/** The first non-zero digit of a run (`end` for a run of zeros). */
const significant = (text: string, start: number, end: number): number => {
  let i = start
  while (i < end && text.charCodeAt(i) === 48) i++
  return i
}

/** Compares two digit runs by value. */
const compareNumbers = (
  a: string,
  [as, ae]: readonly [number, number],
  b: string,
  [bs, be]: readonly [number, number],
): number => {
  const sa = significant(a, as, ae)
  const sb = significant(b, bs, be)
  if (ae - sa !== be - sb) return ae - sa < be - sb ? -1 : 1
  for (let i = 0; i < ae - sa; i++) {
    const x = a.charCodeAt(sa + i)
    const y = b.charCodeAt(sb + i)
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/** Position in both strings and the first case difference seen at equal primary weights. */
class Cursor {
  i = 0
  j = 0
  tertiary = 0
}

/** Two digit runs at the cursor: compared by value, and both skipped. */
const numberStep = (a: string, b: string, c: Cursor): number => {
  const ea = runEnd(a, c.i)
  const eb = runEnd(b, c.j)
  const order = compareNumbers(a, [c.i, ea], b, [c.j, eb])
  c.i = ea
  c.j = eb
  return order
}

/** The primary weight of a character (with `numeric`, every digit starts a number: the digits' weight). */
const primary = (code: number, numeric: boolean): number => (numeric && isDigit(code) ? DIGITS : Number(PRIMARY[code]))

/** One step: a primary difference (-1, 1), or 0 to go on. */
const step = (a: string, b: string, c: Cursor, numeric: boolean): number => {
  const x = a.charCodeAt(c.i)
  const y = b.charCodeAt(c.j)
  if (numeric && isDigit(x) && isDigit(y)) return numberStep(a, b, c)
  const px = primary(x, numeric)
  const py = primary(y, numeric)
  if (px !== py) return px < py ? -1 : 1
  if (c.tertiary === 0 && isUpper(x) !== isUpper(y)) c.tertiary = isUpper(x) ? 1 : -1
  c.i++
  c.j++
  return 0
}

/**
 * The length of the common prefix of two strings, or -1 when it has a character outside printable ASCII. Identical
 * characters weigh nothing, so the collation of printable ASCII starts after them; paths and sources share long
 * prefixes.
 */
const commonPrefix = (a: string, b: string): number => {
  const length = Math.min(a.length, b.length)
  let i = 0
  for (; i < length; i++) {
    const code = a.charCodeAt(i)
    if (code !== b.charCodeAt(i)) break
    if (code < 32 || code > 126) return -1
  }
  return i
}

/** The collation order of two printable ASCII strings whose first `prefix` characters are the same. */
const compareAscii = (a: string, b: string, numeric: boolean, prefix: number): number => {
  const c = new Cursor()
  let start = prefix
  // a digit run the prefix ends in is compared by value from its start
  if (numeric) while (start > 0 && isDigit(a.charCodeAt(start - 1))) start--
  c.i = c.j = start
  while (c.i < a.length && c.j < b.length) {
    const order = step(a, b, c, numeric)
    if (order !== 0) return order
  }
  if (c.i < a.length) return 1
  if (c.j < b.length) return -1
  return c.tertiary
}

/** What fast-lint needs of a collator (`compare` is a function property: it can be passed to `sort` as is). */
export interface Collator {
  readonly compare: (a: string, b: string) => number
}

/** A collator equal to `new Intl.Collator("en", { numeric })`, which it creates only for non-ASCII text. */
export const lazyCollator = (numeric: boolean): Collator => {
  let icu: Intl.Collator | undefined
  return {
    compare: (a: string, b: string): number => {
      if (a === b) return 0
      const prefix = commonPrefix(a, b)
      if (prefix >= 0 && printable(a, prefix) && printable(b, prefix)) return compareAscii(a, b, numeric, prefix)
      icu ??= new Intl.Collator("en", { numeric })
      return icu.compare(a, b)
    },
  }
}
