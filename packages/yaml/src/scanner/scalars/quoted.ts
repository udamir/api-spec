// Single- and double-quoted scalars (YAML 1.2, 7.3.1-7.3.2). A scalar without escapes and line breaks is a span of
// the source; otherwise its value is built from slices.

import {
  invalidCharacter,
  isBlank,
  isBreak,
  isDocumentMarker,
  isFlowIndicator,
  isSpace,
  skipBreak,
} from "../input/characters.ts"
import { earlyKey, keyValue } from "../tokens/simple-keys.ts"
import type { ScanState } from "../tokens/state.ts"
import { DOUBLE_QUOTED, SCALAR, SINGLE_QUOTED } from "../tokens/queue.ts"

/** The single-character escapes of double-quoted scalars (`\x`, `\u`, `\U` and escaped line breaks aside). */
const ESCAPES: Readonly<Record<string, string>> = {
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\x85",
  _: "\xa0",
  L: " ",
  P: " ",
}

const HEX_LENGTH: Readonly<Record<string, number>> = { x: 2, u: 4, U: 8 }

/**
 * The line breaks of a quoted scalar from the break at `pos` and the white space after them; sets `s.folds` and
 * returns the offset of the next content. Fails at the end of the text, at a document marker and, in block
 * context, at a line not indented past the block.
 */
const quotedBreaks = (s: ScanState, pos: number, quote: number): number => {
  const text = s.text
  let breaks = 0
  for (;;) {
    pos = skipBreak(text, pos)
    breaks++
    s.lineStart = pos
    while (text.charCodeAt(pos) === 0x20) pos++
    const indent = pos - s.lineStart
    while (isSpace(text.charCodeAt(pos))) pos++
    const code = text.charCodeAt(pos)
    if (isBreak(code)) continue
    if (pos >= s.length) s.fail("unterminated-scalar", "a quoted scalar is not closed", quote)
    if (indent === 0 && isDocumentMarker(text, s.lineStart)) {
      s.fail("unterminated-scalar", "a document marker inside a quoted scalar", s.lineStart)
    }
    if (indent <= s.indent && s.flowLevel === 0) {
      s.fail("bad-indentation", "a quoted scalar's line must be indented more than its block", s.lineStart)
    }
    s.folds = breaks
    return pos
  }
}

/** The text before a line break at `pos`, without its trailing white space (not before `segment`). */
const trimmed = (text: string, segment: number, pos: number): string => {
  let end = pos
  while (end > segment && isSpace(text.charCodeAt(end - 1))) end--
  return text.slice(segment, end)
}

const fold = (folds: number): string => (folds === 1 ? " " : "\n".repeat(folds - 1))

/** One escape at `pos` (after the `\`): appends its text to `s.built`, returns the offset after it. */
const escape = (s: ScanState, pos: number): number => {
  const text = s.text
  const char = text.charAt(pos)
  const simple = ESCAPES[char]
  if (simple !== undefined) {
    s.built += simple
    return pos + 1
  }
  const length = HEX_LENGTH[char]
  const digits = text.slice(pos + 1, pos + 1 + (length ?? 0))
  if (length === undefined || !/^[0-9A-Fa-f]+$/.test(digits) || digits.length !== length) {
    return s.fail("invalid-escape", "an invalid escape in a double-quoted scalar", pos - 1, pos + 1)
  }
  s.built += String.fromCodePoint(Number.parseInt(digits, 16))
  return pos + 1 + length
}

/** The scalar's end: what follows the closing quote must separate it (or be `:` or a flow indicator). */
const closed = (s: ScanState, pos: number): void => {
  const code = s.text.charCodeAt(pos)
  if (isBlank(code) || code === 0x3a || (s.flowLevel > 0 && isFlowIndicator(code))) return
  s.fail("unexpected-character", "a quoted scalar must be followed by white space", pos)
}

/** A `:` after the closing quote and white space (adjacent in flow context) makes the scalar a key (`earlyKey`). */
const keyColon = (s: ScanState, start: number, end: number): void => {
  const text = s.text
  while (isSpace(text.charCodeAt(end))) end++
  if (text.charCodeAt(end) !== 0x3a) return
  if (s.flowLevel > 0 || isBlank(text.charCodeAt(end + 1))) earlyKey(s, start, end)
}

/**
 * The first character from `pos` that a quoted scalar cannot take as is: a quote, `\\`, a C0 control (a line break,
 * or one that is not nb-json), the end.
 */
const special = (text: string, pos: number, quote: number, length: number): number => {
  for (
    let code = text.charCodeAt(pos);
    code !== quote && code !== 0x5c && (code >= 0x20 || code === 0x09) && pos < length;
  ) {
    code = text.charCodeAt(++pos)
  }
  return pos
}

/** Scans a quoted scalar at `s.pos` (`double`: `"`, else `'`). */
export const scanQuoted = (s: ScanState, double: boolean): void => {
  const text = s.text
  const start = s.pos
  const quote = double ? 0x22 : 0x27
  let pos = special(text, start + 1, quote, s.length)
  const simple = text.charCodeAt(pos) === quote && (double || text.charCodeAt(pos + 1) !== 0x27)
  if (!simple) pos = built(s, start, pos, double)
  keyColon(s, start, pos + 1)
  const queue = s.queue
  const i = queue.push(SCALAR, start, pos + 1)
  queue.style[i] = double ? DOUBLE_QUOTED : SINGLE_QUOTED
  queue.value[i] = simple ? undefined : s.built
  queue.a[i] = start + 1
  queue.b[i] = pos
  s.built = ""
  s.pos = pos + 1
  closed(s, s.pos)
  if (s.pendingValue !== -1 && s.flowLevel === 0) keyValue(s)
}

/**
 * A quoted scalar's value with escapes, `''` and folded line breaks, from its first such character at `pos`:
 * leaves it in `s.built`; the offset of the closing quote.
 */
const built = (s: ScanState, start: number, pos: number, double: boolean): number => {
  const text = s.text
  const quote = double ? 0x22 : 0x27
  let segment = start + 1
  s.built = ""
  for (;;) {
    const code = text.charCodeAt(pos)
    if (code === quote) {
      if (double || text.charCodeAt(pos + 1) !== 0x27) break
      s.built += text.slice(segment, pos + 1)
      segment = pos += 2
    } else if (code === 0x5c && double) {
      segment = pos = backslash(s, segment, pos)
    } else if (isBreak(code)) {
      s.built += trimmed(text, segment, pos)
      segment = pos = quotedBreaks(s, pos, start)
      s.built += fold(s.folds)
    } else if (isJson(code)) pos++
    else unexpected(s, pos, start)
  }
  s.built += text.slice(segment, pos)
  return pos
}

/** nb-json without the line breaks: tab and every character but the C0 controls (not the end of the text). */
const isJson = (code: number): boolean => code >= 0x20 || code === 0x09

/** The end of the text, or a C0 control (not nb-json), at `pos` in the quoted scalar at `start`. */
const unexpected = (s: ScanState, pos: number, start: number): never => {
  if (pos >= s.length) return s.fail("unterminated-scalar", "a quoted scalar is not closed", start)
  return s.fail("invalid-character", invalidCharacter(s.text.charCodeAt(pos)), pos, pos + 1)
}

/** A `\` at `pos` in a double-quoted scalar: an escape, or an escaped line break. */
const backslash = (s: ScanState, segment: number, pos: number): number => {
  const text = s.text
  s.built += text.slice(segment, pos)
  if (!isBreak(text.charCodeAt(pos + 1))) return escape(s, pos + 1)
  const next = quotedBreaks(s, pos + 1, pos)
  s.built += "\n".repeat(s.folds - 1)
  return next
}
