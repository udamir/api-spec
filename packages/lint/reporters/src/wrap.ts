// wrap-ansi 7.0.0 in the mode cliui uses (`hard: true`, default `trim` and `wordWrap`).

import { itemAt } from "@api-spec/lint-core"

import { stringWidth } from "./ansi.ts"

// oxlint-disable-next-line no-control-regex -- ANSI escape introducers
const ESCAPE = /[\u001B\u009B]/
const BELL = "\u0007"
const LINK = "]8;;"
const END_CODE = 39

/** Rows being filled: the finished ones and the current one. */
interface Rows {
  readonly done: string[]
  current: string
}

const newRow = (rows: Rows, text: string): void => {
  rows.done.push(rows.current)
  rows.current = text
}

interface WordState {
  visible: number
  inEscape: boolean
  inLink: boolean
}

/** Tracks escape sequences: true while `char` is inside one (it does not count towards the width). */
const insideEscape = (state: WordState, chars: readonly string[], index: number): boolean => {
  const char = itemAt(chars, index)
  if (ESCAPE.test(char)) {
    state.inEscape = true
    state.inLink = chars.slice(index + 1, index + 1 + LINK.length).join("") === LINK
  }
  if (!state.inEscape) return false
  if (state.inLink ? char === BELL : char === "m") {
    state.inEscape = false
    state.inLink = false
  }
  return true
}

/** Breaks a word that is longer than a row across rows. */
const wrapWord = (rows: Rows, word: string, columns: number): void => {
  // oxlint-disable-next-line typescript/no-misused-spread -- wrap-ansi splits words into code points
  const chars = [...word]
  const state: WordState = { visible: stringWidth(rows.current), inEscape: false, inLink: false }
  for (const [index, char] of chars.entries()) {
    const width = stringWidth(char)
    if (state.visible + width <= columns) rows.current += char
    else {
      newRow(rows, char)
      state.visible = 0
    }
    if (insideEscape(state, chars, index)) continue
    state.visible += width
    if (state.visible === columns && index < chars.length - 1) {
      newRow(rows, "")
      state.visible = 0
    }
  }
  // A last row of only escape sequences joins the row before it.
  const previous = state.visible === 0 && rows.current.length > 0 ? rows.done.pop() : undefined
  if (previous !== undefined) rows.current = previous + rows.current
}

/** Trims trailing spaces, ignoring invisible sequences. */
const trimRight = (row: string): string => {
  const words = row.split(" ")
  let last = words.length
  while (last > 0 && stringWidth(itemAt(words, last - 1)) === 0) last--
  return last === words.length ? row : words.slice(0, last).join(" ") + words.slice(last).join("")
}

/** Places one word: on the current row, on a new row, or broken across rows when longer than a row. */
const placeWord = (rows: Rows, word: string, first: boolean, columns: number): void => {
  rows.current = rows.current.trimStart()
  let rowLength = stringWidth(rows.current)
  if (!first && rowLength > 0) {
    rows.current += " "
    rowLength++
  }
  const length = stringWidth(word)
  if (length > columns) {
    const breaksThisLine = 1 + Math.floor((length - (columns - rowLength) - 1) / columns)
    if (Math.floor((length - 1) / columns) < breaksThisLine) newRow(rows, "")
    wrapWord(rows, word, columns)
    return
  }
  if (rowLength + length > columns && rowLength > 0 && length > 0) newRow(rows, "")
  rows.current += word
}

// oxlint-disable-next-line no-control-regex -- hyperlinks end with BEL
const SGR_OR_LINK = /(?:\[(?<code>\d+)m|\]8;;(?<uri>.*)\u0007)/

/** ansi-styles 4 `codes`: the close code of an open code, 0 or undefined when there is none to write. */
const closeCode = (code: number): number | undefined =>
  [undefined, 22, 22, 23, 24, undefined, undefined, 27, 28, 29][code] ??
  (code % 10 <= 7 && [3, 9].includes(Math.floor(code / 10)) ? 39 : undefined) ??
  (code % 10 <= 7 && [4, 10].includes(Math.floor(code / 10)) ? 49 : undefined)

interface Open {
  code: number | undefined
  uri: string | undefined
}

/** Updates the open style and link after an escape character at `offset`. */
const readEscape = (open: Open, text: string, offset: number): void => {
  const groups = SGR_OR_LINK.exec(text.slice(offset))?.groups
  if (groups?.["code"] !== undefined) {
    const code = Number.parseFloat(groups["code"])
    open.code = code === END_CODE ? undefined : code
  } else if (groups?.["uri"] !== undefined) open.uri = groups["uri"] === "" ? undefined : groups["uri"]
}

/** Closes the open style and link at the end of each row and reopens them on the next. */
const carryEscapes = (text: string): string => {
  const open: Open = { code: undefined, uri: undefined }
  let out = ""
  let offset = 0
  for (const char of text) {
    out += char
    if (ESCAPE.test(char)) readEscape(open, text, offset)
    offset += char.length
    const close = open.code === undefined ? undefined : closeCode(open.code)
    if (text[offset] === "\n") {
      if (open.uri !== undefined) out += `\u001B${LINK}${BELL}`
      if (close) out += `\u001B[${close}m`
    } else if (char === "\n") {
      if (close) out += `\u001B[${String(open.code)}m`
      if (open.uri !== undefined) out += `\u001B${LINK}${open.uri}${BELL}`
    }
  }
  return out
}

const wrapLine = (line: string, columns: number): string => {
  if (line.trim() === "") return ""
  const rows: Rows = { done: [], current: "" }
  line.split(" ").forEach((word, index) => placeWord(rows, word, index === 0, columns))
  const text = [...rows.done, rows.current].map(trimRight).join("\n")
  return ESCAPE.test(text) ? carryEscapes(text) : text
}

/** wrap-ansi 7 `wrapAnsi(text, columns, { hard: true })`. */
export const wrapAnsi = (text: string, columns: number): string =>
  text
    .normalize()
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => wrapLine(line, columns))
    .join("\n")
