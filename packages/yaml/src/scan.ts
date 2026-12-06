// Character classes and the scanning steps of yaml-ast-parser's loader that read no node: line breaks, comments,
// separation space, document markers and the capture of scalar text.

import { appendText } from "./node.ts"
import type { AstNode } from "./node.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"

export const isEol = (code: number): boolean => code === 0x0a || code === 0x0d

export const isWhiteSpace = (code: number): boolean => code === 0x09 || code === 0x20

export const isWsOrEol = (code: number): boolean => code === 0x20 || code === 0x0a || code === 0x09 || code === 0x0d

export const isFlowIndicator = (code: number): boolean =>
  code === 0x2c || code === 0x5b || code === 0x5d || code === 0x7b || code === 0x7d

/** `readLineBreak`: one line break (`\n`, `\r\n` or `\r`), recorded for `positionToLine`. */
export const readLineBreak = (state: State): void => {
  const input = state.input
  const code = input.charCodeAt(state.position)
  if (code === 0x0a) {
    state.position++
  } else if (code === 0x0d) {
    state.position++
    if (input.charCodeAt(state.position) === 0x0a) state.position++
  } else {
    throwError(state, "a line break is expected")
  }
  state.line += 1
  state.lineStart = state.position
  state.recordLine(state.lineStart, state.line)
}

/** `readComment`: from `#` to the end of the line (the comment text itself is not kept). */
export const readComment = (state: State): void => {
  const input = state.input
  let code = 0
  do {
    code = input.charCodeAt(++state.position)
  } while (code !== 0 && !isEol(code))
}

/** The spaces and tabs at the position; each tab is a warning. */
const skipWhiteSpace = (state: State, code: number): number => {
  const input = state.input
  while (code === 0x20 || code === 0x09) {
    if (code === 0x09) state.warnTab()
    code = input.charCodeAt(++state.position)
  }
  return code
}

/** A line break and the indentation after it. */
const skipLine = (state: State): number => {
  readLineBreak(state)
  const input = state.input
  let code = input.charCodeAt(state.position)
  state.lineIndent = 0
  while (code === 0x20) {
    state.lineIndent++
    code = input.charCodeAt(++state.position)
  }
  return code
}

/** The separation space a plain scalar's look-ahead read from here (see `State.aheadFrom`). */
const takeAhead = (state: State): number => {
  state.aheadFrom = -1
  state.position = state.aheadTo
  state.line = state.aheadToLine
  state.lineStart = state.aheadToLineStart
  state.lineIndent = state.aheadToIndent
  return state.aheadBreaks
}

/** `skipSeparationSpace`: spaces, tabs, comments (with `allowComments`) and line breaks; the count of line breaks. */
export const skipSeparationSpace = (state: State, allowComments: boolean): number => {
  if (state.position === state.aheadFrom && state.line === state.aheadLine) return takeAhead(state)
  let lineBreaks = 0
  let code = state.input.charCodeAt(state.position)
  while (code !== 0) {
    code = skipWhiteSpace(state, code)
    if (allowComments && code === 0x23) {
      readComment(state)
      code = state.input.charCodeAt(state.position)
    }
    if (!isEol(code)) break
    code = skipLine(state)
    lineBreaks++
  }
  return lineBreaks
}

/** `testDocumentSeparator`: `---` or `...` followed by a space, a line break or the end. */
export const testDocumentSeparator = (state: State): boolean => {
  const input = state.input
  const at = state.position
  const code = input.charCodeAt(at)
  if ((code !== 0x2d && code !== 0x2e) || input.charCodeAt(at + 1) !== code || input.charCodeAt(at + 2) !== code) {
    return false
  }
  const next = input.charCodeAt(at + 3)
  return next === 0 || isWsOrEol(next)
}

/** `writeFoldedLines`: one line break folds to a space, more to all but one of them. */
export const writeFoldedLines = (scalar: AstNode, count: number): void => {
  if (count === 1) appendText(scalar, " ")
  else if (count > 1) appendText(scalar, "\n".repeat(count - 1))
}

/** yaml-ast-parser's `PATTERN_NON_PRINTABLE`. */
/* oxlint-disable no-control-regex -- the pattern is about control characters */
const NON_PRINTABLE =
  /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/
/* oxlint-enable no-control-regex */

/**
 * A character a captured segment's check is about: a control character other than a tab (line breaks never are in a
 * segment), or one from U+007F up. A segment without one needs no check: the readers flag the segments they capture.
 */
export const needsCheck = (code: number): boolean => (code < 0x20 ? code !== 0x09 : code >= 0x7f)

/** How a captured segment is checked: not at all (the reader saw no character that matters), printable, JSON. */
export const CHECK = { NONE: 0, PRINTABLE: 1, JSON: 2 } as const

/** The JSON character check of a quoted segment: each control character other than a tab is an error. */
const checkJsonCharacters = (state: State, text: string): void => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 && code !== 0x09) throwError(state, "expected valid JSON character")
  }
}

/** `captureSegment`: appends `input[start, end)` to the scalar being read (`state.scalar`). */
export const captureSegment = (state: State, start: number, end: number, check: number): void => {
  const scalar = state.scalar
  if (scalar.start === -1) scalar.start = start
  // yaml-ast-parser's guard: the readers capture forward
  /* v8 ignore next */
  if (start > end) return
  const text = state.input.slice(start, end)
  if (check === CHECK.JSON) checkJsonCharacters(state, text)
  else if (check === CHECK.PRINTABLE && NON_PRINTABLE.test(text)) {
    throwError(state, "the stream contains non-printable characters")
  }
  appendText(scalar, text)
  scalar.end = end
}
