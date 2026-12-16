// The `en` collation of `Intl.Collator` (ICU's root collation) for strings of printable ASCII, without loading ICU:
// characters compare by their primary weight (punctuation and symbols, digits, then letters, case-insensitively);
// when the primary weights are equal, the first lowercase/uppercase difference decides (lowercase first). Other
// strings go to `Intl.Collator`, created on first use (about 5 ms).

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

const isUpper = (code: number): boolean => code >= 65 && code <= 90

const printable = (text: string, from: number): boolean => {
  for (let i = from; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 || code > 126) return false
  }
  return true
}

/** Position in both strings and the first case difference seen at equal primary weights. */
class Cursor {
  i = 0
  j = 0
  tertiary = 0
}

/** One step: a primary difference (-1, 1), or 0 to go on. */
const step = (a: string, b: string, c: Cursor): number => {
  const x = a.charCodeAt(c.i)
  const y = b.charCodeAt(c.j)
  const px = Number(PRIMARY[x])
  const py = Number(PRIMARY[y])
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
const compareAscii = (a: string, b: string, prefix: number): number => {
  const c = new Cursor()
  c.i = c.j = prefix
  while (c.i < a.length && c.j < b.length) {
    const order = step(a, b, c)
    if (order !== 0) return order
  }
  if (c.i < a.length) return 1
  if (c.j < b.length) return -1
  return c.tertiary
}

/** What aspec lint needs of a collator (`compare` is a function property: it can be passed to `sort` as is). */
export interface Collator {
  readonly compare: (a: string, b: string) => number
}

/** A collator equal to `new Intl.Collator("en")`, which it creates only for non-ASCII text. */
export const lazyCollator = (): Collator => {
  let icu: Intl.Collator | undefined
  return {
    compare: (a: string, b: string): number => {
      if (a === b) return 0
      const prefix = commonPrefix(a, b)
      if (prefix >= 0 && printable(a, prefix) && printable(b, prefix)) return compareAscii(a, b, prefix)
      icu ??= new Intl.Collator("en")
      return icu.compare(a, b)
    },
  }
}
