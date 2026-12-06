// Literal and folded block scalars (YAML 1.2, 8.1): the header (chomping and indentation indicators, a comment),
// the content indentation (given or detected from the first non-empty line), line folding and chomping. The value
// is built from one slice per line.

import { isBreak, isDocumentMarker, isSpace, skipBreak } from "./chars.ts"
import { comment } from "./space.ts"
import type { ScanState } from "./state.ts"
import { FOLDED, LITERAL, SCALAR } from "./tokens.ts"

const CLIP = 0
const STRIP = 1
const KEEP = 2

/** The chomping and indentation indicators from `pos`, in either order: sets `s.chomp`, `s.increment`. */
const indicators = (s: ScanState, pos: number): number => {
  s.chomp = CLIP
  s.increment = 0
  for (let i = 0; i < 2; i++) {
    const code = s.text.charCodeAt(pos)
    if ((code === 0x2b || code === 0x2d) && s.chomp === CLIP) s.chomp = code === 0x2b ? KEEP : STRIP
    else if (code >= 0x31 && code <= 0x39 && s.increment === 0) s.increment = code - 0x30
    else break
    pos++
  }
  return pos
}

/** The header after `|` or `>` at `s.pos`: its indicators, white space and a comment; the offset of its line end. */
const header = (s: ScanState): number => {
  const text = s.text
  const end = indicators(s, s.pos + 1)
  let pos = end
  while (isSpace(text.charCodeAt(pos))) pos++
  if (text.charCodeAt(pos) === 0x23 && pos > end) pos = comment(s, pos)
  if (!isBreak(text.charCodeAt(pos)) && pos < s.length) {
    s.fail("invalid-block-header", "a block scalar header has an invalid character", pos)
  }
  return pos
}

/** Whether a line with only white space has a tab before column `indent` (a tab cannot indent). */
const tabIndent = (s: ScanState, pos: number, indent: number): void => {
  if (s.text.charCodeAt(pos) !== 0x09 || pos - s.lineStart >= indent) return
  let end = pos
  while (isSpace(s.text.charCodeAt(end))) end++
  if (isBreak(s.text.charCodeAt(end)) || end >= s.length) {
    s.fail("tab-indentation", "a tab cannot indent a block scalar", pos)
  }
}

/**
 * Detects the content indentation from the lines after the header (at `pos`, a line start): the first non-empty
 * line's indentation, at least `min`; `s.folds` counts the empty lines before it (a last line of spaces without a
 * line break counts too). An empty line indented more than the content is an error.
 */
const detect = (s: ScanState, pos: number, min: number): number => {
  const text = s.text
  let widest = 0
  let widestAt = pos
  s.folds = 0
  for (;;) {
    s.lineStart = pos
    while (text.charCodeAt(pos) === 0x20) pos++
    const indent = pos - s.lineStart
    tabIndent(s, pos, min)
    if (pos >= s.length) {
      if (indent > 0) s.folds++
      s.pos = pos
      return min
    }
    if (!isBreak(text.charCodeAt(pos))) {
      const content = indent > min ? indent : min
      if (widest > content && indent >= min) {
        s.fail("bad-indentation", "a leading empty line is indented more than the block scalar's content", widestAt)
      }
      s.pos = pos
      return content
    }
    if (indent > widest) {
      widest = indent
      widestAt = s.lineStart
    }
    pos = skipBreak(text, pos)
    s.folds++
  }
}

/** Skips the empty lines (indented at most `indent`) from a line start at `pos`; `s.folds` counts them. */
const emptyLines = (s: ScanState, pos: number, indent: number): number => {
  const text = s.text
  s.folds = 0
  for (;;) {
    s.lineStart = pos
    while (pos - s.lineStart < indent && text.charCodeAt(pos) === 0x20) pos++
    tabIndent(s, pos, indent)
    if (pos >= s.length && pos > s.lineStart) s.folds++
    if (!isBreak(text.charCodeAt(pos))) return pos
    pos = skipBreak(text, pos)
    s.folds++
  }
}

/** Whether `pos` starts a content line of the scalar (indented `indent`, not a document marker). */
const isContent = (s: ScanState, pos: number, indent: number): boolean =>
  pos - s.lineStart === indent && pos < s.length && !(indent === 0 && isDocumentMarker(s.text, pos))

/**
 * The content lines from `pos` at `indent`, folded (`folded`) and chomped; leaves `s.pos` after them and
 * `s.contentEnd` at the end of the last one (unchanged when there is none).
 */
const content = (s: ScanState, pos: number, indent: number, folded: boolean): string => {
  const text = s.text
  let end = s.contentEnd
  let value = ""
  let broke = false
  while (isContent(s, pos, indent)) {
    value += "\n".repeat(s.folds)
    const leadingText = !isSpace(text.charCodeAt(pos))
    end = pos
    while (end < s.length && !isBreak(text.charCodeAt(end))) end++
    value += text.slice(pos, end)
    broke = true
    pos = end < s.length ? emptyLines(s, skipBreak(text, end), indent) : end
    if (!isContent(s, pos, indent)) break
    value += separator(s, folded && leadingText, pos)
  }
  if (end >= s.length) s.folds = 0
  s.pos = pos
  s.contentEnd = end
  return chomp(s, value, broke)
}

/**
 * What joins two content lines: in a folded scalar, between two lines that start with text, a space (or nothing when
 * empty lines come between: they give the line breaks); else a line break.
 */
const separator = (s: ScanState, folding: boolean, pos: number): string => {
  if (!folding || isSpace(s.text.charCodeAt(pos))) return "\n"
  return s.folds === 0 ? " " : ""
}

/** The value with its final line break (clip, keep) and trailing empty lines (keep). */
const chomp = (s: ScanState, value: string, broke: boolean): string => {
  if (s.chomp !== STRIP && broke) value += "\n"
  return s.chomp === KEEP ? value + "\n".repeat(s.folds) : value
}

/** Scans a block scalar at `s.pos` (`folded`: `>`, else `|`). */
export const scanBlockScalar = (s: ScanState, folded: boolean): void => {
  const start = s.pos
  const end = header(s)
  const pos = end < s.length ? skipBreak(s.text, end) : end
  let indent: number
  if (s.increment === 0) indent = detect(s, pos, s.indent + 1)
  else {
    indent = (s.indent > 0 ? s.indent : 0) + s.increment
    s.pos = emptyLines(s, pos, indent)
  }
  s.contentEnd = end
  const value = content(s, s.pos, indent, folded)
  const queue = s.queue
  const i = queue.push(SCALAR, start, s.contentEnd)
  queue.style[i] = folded ? FOLDED : LITERAL
  queue.value[i] = value
  s.allowSimpleKey = true
  s.compact = true
}
