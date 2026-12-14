// Spectral's `then.field` paths and the paths nimma's jsonpath-plus fallback reports, as lodash 4.18.1's `toPath` and
// `isKey` read them (behaviour reproduced, written independently, checked against it).

import type { Segment } from "../core/index.ts"

const DOT = 0x2e
const OPEN = 0x5b
const CLOSE = 0x5d
const BACKSLASH = 0x5c
const MINUS = 0x2d

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39
const isQuote = (code: number): boolean => code === 0x22 || code === 0x27
const isLineBreak = (code: number): boolean => code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029
const isSeparator = (code: number): boolean => code === DOT || code === OPEN || code === CLOSE

const digitsEnd = (text: string, from: number): number => {
  let i = from
  while (isDigit(text.charCodeAt(i))) i++
  return i
}

/** `[-12]` or `[1.5]` at `open` (a `[`): the index of its `]`, or -1. */
const numberEnd = (text: string, open: number): number => {
  const start = text.charCodeAt(open + 1) === MINUS ? open + 2 : open + 1
  let end = digitsEnd(text, start)
  if (end === start) return -1
  if (text.charCodeAt(end) === DOT) {
    const fraction = digitsEnd(text, end + 1)
    if (fraction > end + 1) end = fraction
  }
  return text.charCodeAt(end) === CLOSE ? end : -1
}

/** A quoted name at `open` (a `[` before a quote), unescaped, with the index of its `]`; undefined when not one. */
const quoted = (text: string, open: number): { name: string; close: number } | undefined => {
  const quote = text.charCodeAt(open + 1)
  let name = ""
  let from = open + 2
  for (let i = from; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === quote) {
      return text.charCodeAt(i + 1) === CLOSE ? { name: name + text.slice(from, i), close: i + 1 } : undefined
    }
    if (code !== BACKSLASH) continue
    if (i + 1 >= text.length || isLineBreak(text.charCodeAt(i + 1))) return undefined
    name += text.slice(from, i)
    from = ++i
  }
  return undefined
}

/** A segment ends at `index`: the end of the text, a `.`, or `[]`. */
const endsSegment = (text: string, index: number): boolean => {
  const code = text.charCodeAt(index)
  return index >= text.length || code === DOT || (code === OPEN && text.charCodeAt(index + 1) === CLOSE)
}

/** A `[` at `open`: pushes what it starts, if anything, and gives the index to go on from. */
const bracket = (text: string, open: number, out: string[]): number => {
  const next = text.charCodeAt(open + 1)
  if (isDigit(next) || next === MINUS) {
    const close = numberEnd(text, open)
    if (close >= 0) {
      out.push(text.slice(open + 1, close))
      return close + 1
    }
  } else if (isQuote(next)) {
    const name = quoted(text, open)
    if (name !== undefined) {
      out.push(name.name)
      return name.close + 1
    }
  } else if (next === CLOSE && endsSegment(text, open + 2)) out.push("")
  return open + 1
}

/**
 * A field as a list of keys (`a.b[0]['c.d']` → `["a", "b", "0", "c.d"]`), read from left to right:
 * - a run of characters other than `.`, `[` and `]` is a key;
 * - `[` with a number (`-` optional, ASCII digits, an optional fraction: `[-1]`, `[1.5]`) and `]` is the number's text;
 * - `[` with a name in `'` or `"` and `]` is the name, a backslash keeping the character after it (`['a\'b']` → `a'b`;
 *   a backslash before a line break, or a name without its closing quote and `]`, is no name);
 * - an empty key where a `.` or `[]` is followed by another `.`, `[]` or the end (`a..b` → `["a", "", "b"]`, `a.` and
 *   `a[]` → `["a", ""]`), and before a leading `.` (`.a` → `["", "a"]`);
 * - every other character (a `.`, a `]`, a `[` that starts none of the above) separates keys and is dropped
 *   (`a[b]` → `["a", "b"]`, `a[0` → `["a", "0"]`, `""` → `[]`).
 */
export const toFieldPath = (field: string): string[] => {
  const out: string[] = []
  if (field.charCodeAt(0) === DOT) out.push("")
  let i = 0
  while (i < field.length) {
    const code = field.charCodeAt(i)
    if (!isSeparator(code)) {
      const start = i
      while (++i < field.length && !isSeparator(field.charCodeAt(i)));
      out.push(field.slice(start, i))
    } else if (code === OPEN) i = bracket(field, i, out)
    else {
      if (code === DOT && endsSegment(field, i + 1)) out.push("")
      i++
    }
  }
  return out
}

const isWordCode = (code: number): boolean =>
  isDigit(code) || code === 0x5f || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)

const isWord = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (!isWordCode(text.charCodeAt(i))) return false
  return true
}

/** A `[` at `open` closes into a bracket step: a `]` before any other `[`, or a quoted name and `]`. */
const closes = (text: string, open: number): boolean => {
  for (let i = open + 1; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === CLOSE) return true
    if (code === OPEN) break
  }
  return isQuote(text.charCodeAt(open + 1)) && quoted(text, open) !== undefined
}

const hasSteps = (text: string): boolean => {
  if (text.includes(".")) return true
  for (let open = text.indexOf("["); open !== -1; open = text.indexOf("[", open + 1))
    if (closes(text, open)) return true
  return false
}

/**
 * Whether `get` reads `field` on `object` as one key rather than as a path: a field of ASCII letters, digits and `_`
 * only (the empty field too), a field with neither a `.` nor a bracket step (a `[` closed by a `]` before another `[`,
 * or by a quoted name as `toFieldPath` reads it), or a member of `object`, own or inherited.
 */
export const isFieldKey = (field: string, object: object): boolean =>
  isWord(field) || !hasSteps(field) || field in object

const parsed = new Map<string, readonly string[]>()

/**
 * `toFieldPath` once per field: Spectral rulesets name few fields and lint many nodes with them. The cache is
 * cleared past a bound (a program can build fields without limit); callers copy the path before handing it out.
 */
export const fieldPathOf = (field: string): readonly string[] => {
  let path = parsed.get(field)
  if (path === undefined) {
    if (parsed.size > 4096) parsed.clear()
    parsed.set(field, (path = toFieldPath(field)))
  }
  return path
}

/** `JSONPath.toPathString` then `toFieldPath`, as nimma's fallback turns a jsonpath-plus path into Spectral's. */
export const plusPath = (path: readonly Segment[]): string[] => {
  let text = ""
  for (const segment of path) {
    const name = String(segment)
    if (/^(?:~|\^|@.*?\(\))$/u.test(name)) continue
    text += /^[0-9*]+$/u.test(name) ? `[${name}]` : `['${name}']`
  }
  return toFieldPath(text)
}
