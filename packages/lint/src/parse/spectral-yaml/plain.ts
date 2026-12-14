// `readPlainScalar` of yaml-ast-parser's loader. The original tests every character against every way a plain
// scalar can end; here a run of characters that cannot end it (letters, digits, most punctuation) is skipped by a
// tight loop first, and only the others take the original's path. Segments are checked for non-printable characters
// only when the loop saw a character the check is about.

import { newScalar, STYLE } from "./node.ts"
import {
  captureSegment,
  CHECK,
  isEol,
  isFlowIndicator,
  isWhiteSpace,
  isWsOrEol,
  needsCheck,
  skipSeparationSpace,
  testDocumentSeparator,
  writeFoldedLines,
} from "./scan.ts"
import type { State } from "./state.ts"

/** Characters that cannot start a plain scalar: white space, line breaks, flow and other indicators. */
const NOT_FIRST = new Uint8Array(128)
for (const character of " \t\n\r,[]{}#&*!|>'\"%@`") NOT_FIRST[character.charCodeAt(0)] = 1

const startsPlain = (state: State, code: number, withinFlow: boolean): boolean => {
  if (code < 128 && NOT_FIRST[code] === 1) return false
  if (code !== 0x3f && code !== 0x2d) return true
  const following = state.input.charCodeAt(state.position + 1)
  return !(isWsOrEol(following) || (withinFlow && isFlowIndicator(following)))
}

/** The character ends a plain scalar: `: `, ` #`, a document marker at a line start, a flow indicator in a flow. */
const endsPlain = (state: State, code: number, withinFlow: boolean): boolean => {
  const input = state.input
  if (code === 0x3a) {
    const following = input.charCodeAt(state.position + 1)
    return isWsOrEol(following) || (withinFlow && isFlowIndicator(following))
  }
  if (code === 0x23) return isWsOrEol(input.charCodeAt(state.position - 1))
  return (state.position === state.lineStart && testDocumentSeparator(state)) || (withinFlow && isFlowIndicator(code))
}

/** Spaces only (no tab, which warns when read again) between two positions. */
const onlySpaces = (input: string, from: number, to: number): boolean => {
  for (let i = from; i < to; i++) if (input.charCodeAt(i) !== 0x20) return false
  return true
}

/**
 * Keeps the separation space just read (from the line break at `state.aheadFrom` on line `state.aheadLine`) for the
 * reader that reads it again from `captureEnd`: only when reading it again does nothing else (no tab warning, no
 * comment after it). See `State.aheadFrom`.
 */
const keepAhead = (state: State, captureEnd: number, breaks: number): void => {
  const eol = state.aheadFrom
  state.aheadFrom = -1
  if (state.input.charCodeAt(state.position) === 0x23 || !onlySpaces(state.input, captureEnd, eol)) return
  state.aheadFrom = captureEnd
  state.aheadTo = state.position
  state.aheadToLine = state.line
  state.aheadToLineStart = state.lineStart
  state.aheadToIndent = state.lineIndent
  state.aheadBreaks = breaks
}

/** At a line break inside a plain scalar: true when the next line continues it, else the position is rewound. */
const continuesPlain = (state: State, nodeIndent: number, captureEnd: number): boolean => {
  const line = state.line
  const lineStart = state.lineStart
  const lineIndent = state.lineIndent
  const eol = state.position
  const warnings = state.errors.length
  const breaks = skipSeparationSpace(state, false)
  if (state.lineIndent >= nodeIndent) return true
  if (state.errors.length === warnings) {
    state.aheadFrom = eol
    state.aheadLine = line
    keepAhead(state, captureEnd, breaks)
  }
  state.position = captureEnd
  state.line = line
  state.lineStart = lineStart
  state.lineIndent = lineIndent
  return false
}

/**
 * Characters that change nothing in the loop when no line was folded just before: not a space, `:`, `#`, a line
 * break or the end, and no flow indicator inside a flow collection. (`-` and `.` start a document marker at the
 * start of a line: the loop only skips characters after it.)
 */
const isPlainSafe = (code: number, withinFlow: boolean): boolean =>
  code > 0x3a
    ? !withinFlow || (code !== 0x5b && code !== 0x5d && code !== 0x7b && code !== 0x7d)
    : code > 0x20 && code !== 0x23 && code !== 0x3a && (!withinFlow || code !== 0x2c)

/** A character at or above U+007F in the last run `skipSafe` skipped. */
let sawHigh = false

/** The position after a run of safe characters from `position`. */
const skipSafe = (input: string, position: number, withinFlow: boolean): number => {
  for (;;) {
    const code = input.charCodeAt(position)
    if (!isPlainSafe(code, withinFlow)) return position
    if (code >= 0x7f) sawHigh = true
    position++
  }
}

/** The scan of a plain scalar: where its segments start and end, whether one needs the check, the folded line. */
interface Scan {
  start: number
  end: number
  check: boolean
  pending: boolean
  line: number
}

const scan: Scan = { start: 0, end: 0, check: false, pending: false, line: 0 }

/** The folded line breaks before the next line's text: the segment so far, then the folds. */
const fold = (state: State): void => {
  const before = state.position
  captureSegment(state, scan.start, scan.end, scan.check ? CHECK.PRINTABLE : CHECK.NONE)
  // an error moved the position: the next segment can take in a character the loop did not see
  scan.check = state.position !== before
  writeFoldedLines(state.scalar, state.line - scan.line)
  scan.start = scan.end = state.position
  scan.pending = false
}

/** One character the tight loop did not skip: false when it ends the scalar. */
const step = (state: State, code: number, nodeIndent: number, withinFlow: boolean): boolean => {
  if (endsPlain(state, code, withinFlow)) return false
  if (isEol(code)) {
    scan.line = state.line
    if (!continuesPlain(state, nodeIndent, scan.end)) return false
    scan.pending = true
    return true
  }
  if (scan.pending) fold(state)
  if (needsCheck(code)) scan.check = true
  if (!isWhiteSpace(code)) scan.end = state.position + 1
  state.position++
  return true
}

/** The loop of `readPlainScalar`; false when the position passed the end of the text. */
const scanPlain = (state: State, nodeIndent: number, withinFlow: boolean): boolean => {
  const input = state.input
  let code = input.charCodeAt(state.position)
  while (code !== 0) {
    if (!scan.pending && state.position !== state.lineStart) {
      const end = skipSafe(input, state.position, withinFlow)
      if (end !== state.position) {
        if (sawHigh) {
          scan.check = true
          sawHigh = false
        }
        scan.end = state.position = end
        code = input.charCodeAt(end)
        continue
      }
    }
    if (!step(state, code, nodeIndent, withinFlow)) break
    code = input.charCodeAt(state.position)
    // past the end of the text (a flow collection can step over its last character after an error)
    if (state.position >= input.length) return false
  }
  return true
}

/** `readPlainScalar`. The new scalar becomes the result even when none is read (as in yaml-ast-parser). */
export const readPlainScalar = (state: State, nodeIndent: number, withinFlow: boolean): boolean => {
  const scalar = newScalar()
  scalar.style = STYLE.PLAIN
  state.result = scalar
  state.scalar = scalar
  if (!startsPlain(state, state.input.charCodeAt(state.position), withinFlow)) return false
  state.kind = "scalar"
  scan.start = scan.end = state.position
  scan.check = false
  scan.pending = false
  if (!scanPlain(state, nodeIndent, withinFlow)) return false
  captureSegment(state, scan.start, scan.end, scan.check ? CHECK.PRINTABLE : CHECK.NONE)
  return true
}
