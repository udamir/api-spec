// `readSingleQuotedScalar` and `readDoubleQuotedScalar` of yaml-ast-parser's loader. A segment gets the JSON
// character check only when the loop saw a control character in it (or skipped characters after an error).

import { appendText, itemAt, newScalar, STYLE } from "./node.ts"
import type { AstNode } from "./node.ts"
import { captureSegment, CHECK, isEol, skipSeparationSpace, testDocumentSeparator, writeFoldedLines } from "./scan.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"

/** The segment being read: where it starts and ends, and whether it needs the check. */
interface Segment {
  start: number
  end: number
  dirty: boolean
}

const segment: Segment = { start: 0, end: 0, dirty: false }

/** The character at the position; the end of the text past its end (where yaml-ast-parser would loop forever). */
const codeAt = (state: State): number => {
  const code = state.input.charCodeAt(state.position)
  return code === code ? code : 0
}

const startQuoted = (state: State, style: number): void => {
  const scalar = newScalar()
  scalar.style = style
  state.kind = "scalar"
  state.result = scalar
  state.scalar = scalar
  scalar.start = state.position
  state.position++
  segment.start = segment.end = state.position
  segment.dirty = false
}

/** The segment up to `end` (a quote or an escape), then a new one. */
const capture = (state: State, end: number): void => {
  captureSegment(state, segment.start, end, segment.dirty ? CHECK.JSON : CHECK.NONE)
  segment.dirty = false
}

/** A line break: the line so far, then the folded break. */
const fold = (state: State): void => {
  capture(state, segment.end)
  writeFoldedLines(state.scalar, skipSeparationSpace(state, false))
  segment.start = segment.end = state.position
}

/**
 * Any other character (a control character other than a tab makes the segment's check run), and the run of
 * characters after it that cannot end or interrupt the scalar (none of them can be at a line start).
 */
const advance = (state: State, code: number): void => {
  if (code < 0x20 && code !== 0x09) segment.dirty = true
  const input = state.input
  let position = state.position + 1
  for (;;) {
    const next = input.charCodeAt(position)
    if (!(next >= 0x20) || next === 0x27 || next === 0x22 || next === 0x5c) break
    position++
  }
  state.position = position
  segment.end = position
}

/** A document marker at the start of a line: an error, which skips to the end of the line. */
const atMarker = (state: State, reason: string): boolean => {
  if (state.position !== state.lineStart || !testDocumentSeparator(state)) return false
  throwError(state, reason)
  segment.dirty = true
  return true
}

/** A quote inside a single-quoted scalar: the end, or `''` (a quote). */
const singleQuote = (state: State, scalar: AstNode): boolean => {
  capture(state, state.position)
  const code = state.input.charCodeAt(++state.position)
  scalar.end = state.position
  if (code !== 0x27) return true
  segment.start = segment.end = state.position
  state.position++
  return false
}

/** `readSingleQuotedScalar`: true when read, false when not one, undefined after the error at the end of the text. */
export const readSingleQuotedScalar = (state: State): boolean | undefined => {
  if (state.input.charCodeAt(state.position) !== 0x27) return false
  startQuoted(state, STYLE.SINGLE)
  const scalar = state.scalar
  let code = 0
  while ((code = codeAt(state)) !== 0) {
    if (code === 0x27) {
      if (singleQuote(state, scalar)) return true
    } else if (isEol(code)) {
      fold(state)
    } else if (!atMarker(state, "unexpected end of the document within a single quoted scalar")) {
      advance(state, code)
      scalar.end = state.position
    }
  }
  throwError(state, "unexpected end of the stream within a single quoted scalar")
  return undefined
}

const ESCAPES: readonly string[] = (() => {
  const table: string[] = Array.from({ length: 256 }, () => "")
  const pairs: [string, string][] = [
    ["0", "\x00"],
    ["a", "\x07"],
    ["b", "\x08"],
    ["t", "\x09"],
    ["\t", "\x09"],
    ["n", "\x0A"],
    ["v", "\x0B"],
    ["f", "\x0C"],
    ["r", "\x0D"],
    ["e", "\x1B"],
    [" ", " "],
    ['"', '"'],
    ["/", "/"],
    ["\\", "\\"],
    ["N", "\x85"],
    ["_", "\xA0"],
    ["L", " "],
    ["P", " "],
  ]
  for (const [escape, text] of pairs) table[escape.charCodeAt(0)] = text
  return table
})()

const hexLength = (code: number): number => (code === 0x78 ? 2 : code === 0x75 ? 4 : code === 0x55 ? 8 : 0)

const fromHexCode = (code: number): number => {
  if (code >= 0x30 && code <= 0x39) return code - 0x30
  const lower = code | 0x20
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x61 + 10 : -1
}

const fromCodePoint = (code: number): string =>
  code <= 0xffff
    ? String.fromCharCode(code)
    : String.fromCharCode(((code - 0x010000) >> 10) + 0xd800, ((code - 0x010000) & 0x03ff) + 0xdc00)

/** A `\x`, `\u` or `\U` escape: each digit that is not hexadecimal is an error and counts as nothing. */
const readHexEscape = (state: State, length: number): void => {
  let result = 0
  for (; length > 0; length--) {
    const digit = fromHexCode(state.input.charCodeAt(++state.position))
    if (digit >= 0) result = (result << 4) + digit
    else throwError(state, "expected hexadecimal character")
  }
  appendText(state.scalar, fromCodePoint(result))
  state.position++
}

/** An escape after `\`: a folded line break, a simple escape, a hexadecimal one, or an error. */
const readEscape = (state: State): void => {
  capture(state, state.position)
  const code = state.input.charCodeAt(++state.position)
  if (isEol(code)) {
    skipSeparationSpace(state, false)
  } else if (code < 256 && ESCAPES[code] !== "") {
    appendText(state.scalar, itemAt(ESCAPES, code))
    state.position++
  } else if (hexLength(code) > 0) {
    readHexEscape(state, hexLength(code))
  } else {
    throwError(state, "unknown escape sequence")
  }
  segment.start = segment.end = state.position
}

/** `readDoubleQuotedScalar`: true when read, false when not one, undefined after the error at the end of the text. */
export const readDoubleQuotedScalar = (state: State): boolean | undefined => {
  if (state.input.charCodeAt(state.position) !== 0x22) return false
  startQuoted(state, STYLE.DOUBLE)
  let code = 0
  while ((code = codeAt(state)) !== 0) {
    if (code === 0x22) {
      capture(state, state.position)
      state.position++
      state.scalar.end = state.position
      return true
    }
    if (code === 0x5c) readEscape(state)
    else if (isEol(code)) fold(state)
    else if (!atMarker(state, "unexpected end of the document within a double quoted scalar")) advance(state, code)
  }
  throwError(state, "unexpected end of the stream within a double quoted scalar")
  return undefined
}
