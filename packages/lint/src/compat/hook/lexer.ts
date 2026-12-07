// A small JavaScript scanner for the module hook: the code with comments and quoted strings blanked out (same
// length, line breaks kept), so that identifiers and `import` statements can be found with regular expressions.
// Template literals are left as they are; a `/` after an operator or a keyword starts a regular expression.

const REGEX_AFTER: ReadonlySet<string> = new Set("(,=:[!&|?{};+-*%<>~^")
const REGEX_KEYWORDS = /(?:^|[^\w$])(?:return|typeof|case|in|of|new|delete|void|throw|instanceof|yield|await)\s*$/

/** A regular expression group or array item that may be absent, as text. */
export const orEmpty = (value: string | undefined): string => value ?? ""

const blank = (text: string): string => text.replace(/[^\n]/g, " ")

/** The end (exclusive) of a quoted string starting at `start`. */
const stringEnd = (code: string, start: number): number => {
  const quote = code[start]
  let i = start + 1
  while (i < code.length && code[i] !== quote && code[i] !== "\n") i += code[i] === "\\" ? 2 : 1
  return Math.min(i + 1, code.length)
}

const CLASS_STEP: Readonly<Record<string, boolean>> = { "[": true, "]": false }

/** The end (exclusive) of a regular expression literal starting at `start`, flags included. */
const regexEnd = (code: string, start: number): number => {
  let i = start + 1
  let inClass = false
  while (i < code.length && code[i] !== "\n" && (inClass || code[i] !== "/")) {
    const char = code.charAt(i)
    if (char === "\\") i++
    inClass = CLASS_STEP[char] ?? inClass
    i++
  }
  const rest = code.slice(i + 1)
  const flags = rest.length - rest.replace(/^[a-z]*/i, "").length
  return Math.min(i + 1 + flags, code.length)
}

const startsRegex = (code: string, at: number): boolean => {
  const before = code.slice(0, at).trimEnd()
  const last = before.at(-1)
  return last === undefined || REGEX_AFTER.has(last) || REGEX_KEYWORDS.test(before)
}

interface Token {
  readonly end: number
  readonly blank: boolean
}

/** The end of a comment, or of the text when it is not closed. */
const commentEnd = (code: string, i: number): Token => {
  const line = code[i + 1] === "/"
  const end = code.indexOf(line ? "\n" : "*/", i + 2)
  if (end === -1) return { end: code.length, blank: true }
  return { end: line ? end : end + 2, blank: true }
}

/** The end of a comment, string or regular expression starting at `i`, or undefined for code. */
const tokenEnd = (code: string, i: number): Token | undefined => {
  const char = code[i]
  if (char === "'" || char === '"') return { end: stringEnd(code, i), blank: true }
  if (char !== "/") return undefined
  const next = code[i + 1]
  if (next === "/" || next === "*") return commentEnd(code, i)
  return startsRegex(code, i) ? { end: regexEnd(code, i), blank: false } : undefined
}

/** `code` with comments and the contents of quoted strings replaced by spaces (quotes kept). */
export const blankNonCode = (code: string): string => {
  let out = ""
  let i = 0
  while (i < code.length) {
    const token = tokenEnd(code, i)
    if (token === undefined) {
      out += code[i]
      i++
      continue
    }
    const text = code.slice(i, token.end)
    const quoted = text.startsWith("'") || text.startsWith('"')
    out += !token.blank ? text : quoted ? `${text.charAt(0)}${blank(text.slice(1, -1))}${text.slice(-1)}` : blank(text)
    i = token.end
  }
  return out
}
