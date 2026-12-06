// Where nodes end, by the conventions of yaml 2's ranges (the spans aspec's CLI reports): a collection ends where its
// last entry's line ends, and that line end takes in what yaml attaches to the entry: the blanks, a comment and the
// line break after it, then the comment lines indented deeper than the collection that follow (blank lines between
// them too). Comment lines after a nested block collection stay with it when one of them is indented as deep as the
// collection, else they belong to the collection around it. Block scalars end after their last line of text, or
// after their trailing empty lines when those are part of the value (`+`) or there is no text.

const SPACE = 0x20
const TAB = 0x09
const LF = 0x0a
const CR = 0x0d
const HASH = 0x23

/** The offset after the blanks at `at`. */
export const skipBlanks = (text: string, at: number): number => {
  let i = at
  for (let code = text.charCodeAt(i); code === SPACE || code === TAB; code = text.charCodeAt(++i));
  return i
}

/** The offset of the next node from `at`: after blanks, line breaks and comments. */
export const skipToContent = (text: string, at: number): number => {
  let i = skipBlanks(text, at)
  for (let code = text.charCodeAt(i); code === LF || code === CR || code === HASH; code = text.charCodeAt(i)) {
    i = skipBlanks(text, afterBreak(text, code === HASH ? lineBreak(text, i) : i))
  }
  return i
}

/** The offset of the line break at or after `at` (or the text's end). */
const lineBreak = (text: string, at: number): number => {
  let i = at
  for (let code = text.charCodeAt(i); i < text.length && code !== LF && code !== CR; code = text.charCodeAt(++i));
  return i
}

/** The offset after the line break at `at`, or `at` when none is there. */
const afterBreak = (text: string, at: number): number => {
  const code = text.charCodeAt(at)
  if (code === CR) return text.charCodeAt(at + 1) === LF ? at + 2 : at + 1
  return code === LF ? at + 1 : at
}

/** The end of a node's line from `at` (after the node): blanks, a comment and one line break. */
export const lineEnd = (text: string, at: number): number => {
  const i = skipBlanks(text, at)
  return afterBreak(text, text.charCodeAt(i) === HASH ? lineBreak(text, i) : i)
}

/** yaml's indentation of the line starting at `at`: its leading spaces when it starts with one, else 0. */
const indentOf = (text: string, at: number, first: number): number => (text.charCodeAt(at) === SPACE ? first - at : 0)

/**
 * The end of the comment lines, indented more than `indent`, that follow the line start `at` (blank lines between
 * them included): yaml attaches them to the entry that ends at `at`.
 */
export const attachedEnd = (text: string, at: number, indent: number): number => {
  let end = at
  let i = at
  while (i < text.length) {
    const first = skipBlanks(text, i)
    const code = text.charCodeAt(first)
    if (code === HASH && indentOf(text, i, first) > indent) end = i = afterBreak(text, lineBreak(text, first))
    else if (code === LF || code === CR) i = afterBreak(text, first)
    else break
  }
  return end
}

/** Whether the lines from `from` to `to` hold a comment indented at least `indent` (a block collection keeps them). */
export const keepsComments = (text: string, from: number, to: number, indent: number): boolean => {
  if (indent === 0) return false
  for (let i = from; i < to;) {
    const first = skipBlanks(text, i)
    if (text.charCodeAt(first) === HASH && indentOf(text, i, first) >= indent) return true
    i = afterBreak(text, lineBreak(text, first))
  }
  return false
}

/** The column (0-based) of `at` in its line. */
export const columnOf = (text: string, at: number): number => {
  let i = at
  for (let code = text.charCodeAt(i - 1); i > 0 && code !== LF && code !== CR; code = text.charCodeAt(--i - 1));
  return at - i
}

/**
 * The end of a block scalar whose header is at `header` and whose text ends at `end` (the event's span), as yaml's
 * lexer takes it: after its last line, and after the lines of spaces that follow it, except, without `+` chomping,
 * those at the end indented no deeper than its text (for a scalar without text, than the line after it); the first
 * line after the header always stays.
 */
export const blockScalarEnd = (text: string, header: number, end: number, empty: boolean): number => {
  const last = lineBreak(text, empty ? header : end)
  if (last >= text.length) return text.length
  const first = afterBreak(text, lineBreak(text, header))
  const indent = keeps(text, header) ? -1 : spacesAfterBlankLines(text, first)
  return trailingLines(text, afterBreak(text, last), indent, empty ? first : -1)
}

/**
 * After the lines of spaces from `at` that a block scalar takes: all of them (`indent` -1), else up to the last one
 * indented deeper than `indent` or starting at `first`.
 */
const trailingLines = (text: string, at: number, indent: number, first: number): number => {
  let result = at
  for (let i = at; i < text.length;) {
    let j = i
    while (text.charCodeAt(j) === SPACE) j++
    const code = text.charCodeAt(j)
    if (j < text.length && code !== LF && code !== CR) break
    const next = afterBreak(text, j)
    if (indent === -1 || j - i > indent || i === first) result = next
    i = next === j ? text.length : next
  }
  return result
}

/** The leading spaces of the first line from `at` that is not blank (the last, partial line at the text's end). */
const spacesAfterBlankLines = (text: string, at: number): number => {
  let i = at
  for (;;) {
    let j = i
    while (text.charCodeAt(j) === SPACE) j++
    const code = text.charCodeAt(j)
    if (j >= text.length || (code !== LF && code !== CR)) return j - i
    i = afterBreak(text, j)
  }
}

/** Whether a comment is between `from` and `to` (only blanks, line breaks and comments are). */
export const hasComment = (text: string, from: number, to: number): boolean => {
  const at = text.indexOf("#", from)
  return at !== -1 && at < to
}

/** Whether a block scalar header (`|` or `>` at `start`) has the keep indicator `+`. */
const keeps = (text: string, start: number): boolean => {
  for (let i = start + 1; ; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x2b) return true
    if (code !== 0x2d && !(code >= 0x30 && code <= 0x39)) return false
  }
}

/**
 * Where yaml puts an empty key in a flow collection: after the `,`, `[` or `{` before `at` (white space between), or
 * after the blanks at `at` (an explicit key `?`).
 */
export const flowEmptyKey = (text: string, at: number): number => {
  let i = at - 1
  for (
    let code = text.charCodeAt(i);
    code === SPACE || code === TAB || code === LF || code === CR;
    code = text.charCodeAt(--i)
  );
  const code = text.charCodeAt(i)
  return code === 0x2c || code === 0x5b || code === 0x7b ? i + 1 : skipBlanks(text, at)
}

/**
 * The offset of a document end marker `...` that follows `from` (a line start) with only blank and comment lines
 * before it, or -1: yaml reads an empty document there.
 */
export const loneDocumentEnd = (text: string, from: number): number => {
  let i = from === 0 && text.charCodeAt(0) === 0xfeff ? 1 : from
  while (i < text.length) {
    const first = skipBlanks(text, i)
    const code = text.charCodeAt(first)
    if (code === HASH) i = afterBreak(text, lineBreak(text, first))
    else if (code === LF || code === CR) i = afterBreak(text, first)
    else return first === i && text.startsWith("...", i) && isEnd(text.charCodeAt(i + 3)) ? i : -1
  }
  return -1
}

/** Whether `code` ends a token: a blank, a line break, or the end of the text (NaN). */
export const isEnd = (code: number): boolean =>
  code !== code || code === SPACE || code === TAB || code === LF || code === CR
