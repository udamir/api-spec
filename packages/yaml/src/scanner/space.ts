// White space, comments and line breaks between tokens. In block context a line break re-allows simple keys and a
// block collection; a tab may separate tokens but never indent a block structure (YAML 1.2, 6.1).

import { isBreak, isSpace, skipBreak } from "./chars.ts"
import type { ScanState } from "./state.ts"

/** Skips to the next token, recording comments. */
export const scanToNextToken = (s: ScanState): void => {
  const text = s.text
  let pos = s.pos
  for (;;) {
    let code = text.charCodeAt(pos)
    while (code === 0x20) code = text.charCodeAt(++pos)
    if (code === 0x09) {
      pos = skipTabs(s, pos)
      code = text.charCodeAt(pos)
    }
    if (code === 0x23) {
      pos = comment(s, pos)
      code = text.charCodeAt(pos)
    }
    if (!isBreak(code)) break
    pos = skipBreak(text, pos)
    s.lineStart = pos
    if (s.flowLevel === 0) {
      s.allowSimpleKey = true
      s.compact = true
    }
  }
  s.pos = pos
}

/**
 * White space from a tab at `pos`. In block context a tab in a line's indentation is only allowed before a comment,
 * a line break or a flow node indented past the block. A tab never separates a block collection from what
 * comes before it on its line (compact collections are indented with spaces).
 */
const skipTabs = (s: ScanState, pos: number): number => {
  const text = s.text
  const indentation = isIndentation(text, s.lineStart, pos)
  let end = pos
  while (isSpace(text.charCodeAt(end))) end++
  if (s.flowLevel > 0) return end
  s.compact = false
  const code = text.charCodeAt(end)
  if (!indentation || code === 0x23 || isBreak(code) || end >= s.length) return end
  if (pos - s.lineStart <= s.indent) s.fail("tab-indentation", "a tab cannot indent a block structure", pos)
  return end
}

/** Whether `[from, to)` holds only spaces. */
const isIndentation = (text: string, from: number, to: number): boolean => {
  for (let i = from; i < to; i++) if (text.charCodeAt(i) !== 0x20) return false
  return true
}

/** A comment from `#` at `pos` to the end of the line; it must follow white space or start the line. */
export const comment = (s: ScanState, pos: number): number => {
  const text = s.text
  if (pos > s.lineStart && !isSpace(text.charCodeAt(pos - 1))) {
    s.fail("comment-without-space", "a comment must be separated from other tokens by white space", pos)
  }
  let end = pos + 1
  while (end < s.length && !isBreak(text.charCodeAt(end))) end++
  s.comments?.push(pos, end)
  return end
}
