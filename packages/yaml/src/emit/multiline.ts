// Multi-row scalars of a string with line breaks: literal and folded block scalars, and single-quoted or plain flow
// scalars over several rows. Each returns the rows joined with `\n` (no final line break; an empty row stays empty,
// the others start with `pad`), or undefined when the style cannot write the value exactly. The block header carries
// the chomping indicator (`-`: no final line break, none: one, `+`: more; a string of line breaks only is not a block) and an
// indentation indicator (`indicator`) when the first line with text starts with a space.

import { at } from "./at.ts"
import { badStart, PLAIN, scan } from "./classify.ts"

/** Characters a multi-row scalar must not carry: controls but tab and line feed, DEL, C1, NBSP, U+2028/9, BOM, U+FFFE/F. */
const UNSAFE =
  // oxlint-disable-next-line no-control-regex -- the control characters are what it finds
  /[\u0000-\u0008\u000b-\u001f\u007f-\u00a0\u2028\u2029\ufeff\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
/** A line ending in a space or a tab: block scalars cannot keep it for every reader (the CLI's rule). */
const TRAILING = /[ \t](?:\n|$)/

/** Adds `lines` to `rows` after `pad`; empty lines stay empty. */
const indented = (lines: readonly string[], pad: string, rows: string[]): void => {
  for (const line of lines) rows.push(line === "" ? "" : pad + line)
}

interface Block {
  /** The lines of the value without its final line breaks. */
  readonly lines: string[]
  /** The chomping indicator. */
  readonly chomp: string
  /** Empty rows after the lines. */
  readonly after: number
  /** Whether the first line with text starts with a space. */
  readonly spaced: boolean
}

/** The value split for a block scalar, or undefined when no block scalar can carry it. */
const block = (s: string): Block | undefined => {
  if (UNSAFE.test(s) || TRAILING.test(s)) return undefined
  let end = s.length
  while (end > 0 && s.charCodeAt(end - 1) === 0x0a) end--
  // a string of line breaks only: some readers cannot read a block scalar without text at the root
  if (end === 0) return undefined
  const breaks = s.length - end
  const lines = s.slice(0, end).split("\n")
  let first = 0
  while (s.charCodeAt(first) === 0x0a) first++
  return {
    lines,
    chomp: breaks === 0 ? "-" : breaks === 1 ? "" : "+",
    after: breaks - 1,
    spaced: s.charCodeAt(first) === 0x20,
  }
}

const header = (indicator: string, value: Block, style: string): string | undefined => {
  if (!value.spaced) return style + value.chomp
  return indicator === "" ? undefined : style + indicator + value.chomp
}

const finish = (rows: string[], after: number): string => {
  for (let i = 0; i < after; i++) rows.push("")
  return rows.join("\n")
}

/** A literal block scalar (`|`); `indicator` is the indentation indicator, "" where none may be written. */
export const literal = (s: string, pad: string, indicator: string): string | undefined => {
  const value = block(s)
  const head = value === undefined ? undefined : header(indicator, value, "|")
  if (value === undefined || head === undefined) return undefined
  const rows = [head]
  indented(value.lines, pad, rows)
  return finish(rows, value.after)
}

const isBlank = (c: number): boolean => c === 0x20 || c === 0x09

const isSpaced = (line: string): boolean => line.startsWith(" ") || line.startsWith("\t")

/** A normal line split at single spaces so that no piece is longer than `width` (where a space allows it). */
const wrap = (line: string, width: number, pad: string, rows: string[]): void => {
  let start = 0
  while (line.length - start > width) {
    let cut = -1
    for (let i = start + 1; i < line.length - 1 && (cut === -1 || i - start <= width); i++)
      if (line.charCodeAt(i) === 0x20 && !isBlank(line.charCodeAt(i - 1)) && !isBlank(line.charCodeAt(i + 1))) cut = i
    if (cut === -1) break
    rows.push(pad + line.slice(start, cut))
    start = cut + 1
  }
  rows.push(pad + line.slice(start))
}

/** Whether the line break after `lines[i]` would be folded into a space: between two normal lines (empty ones between). */
const folds = (lines: readonly string[], i: number): boolean => {
  const line = at(lines, i)
  if (line === "" || isSpaced(line)) return false
  let next = i + 1
  while (lines[next] === "") next++
  const following = lines[next]
  return following !== undefined && !isSpaced(following)
}

/** A folded block scalar (`>`): an empty row added where a line break would fold, long lines folded at `width`. */
export const folded = (s: string, pad: string, indicator: string, width: number): string | undefined => {
  const value = block(s)
  const head = value === undefined ? undefined : header(indicator, value, ">")
  if (value === undefined || head === undefined) return undefined
  const rows = [head]
  const { lines } = value
  for (let i = 0; i < lines.length; i++) {
    const line = at(lines, i)
    if (line === "") rows.push("")
    else if (width > 0 && !isSpaced(line)) wrap(line, width, pad, rows)
    else rows.push(pad + line)
    if (folds(lines, i)) rows.push("")
  }
  return finish(rows, value.after)
}

const blankEdge = (line: string): boolean => isSpaced(line) || line.endsWith(" ") || line.endsWith("\t")

/** Whether every line can be a row of a multi-row plain scalar. */
const plainLines = (lines: readonly string[]): boolean => {
  if (lines[0] === "" || lines.at(-1) === "") return false
  return lines.every((line) => line === "" || (scan(line) === PLAIN && !badStart(line)))
}

/** Whether `lines` (of a string without unsafe characters) can be the rows of a flow scalar quoted by `quote`. */
const flowable = (lines: readonly string[], quote: string): boolean =>
  !lines.some(blankEdge) && (quote !== "" || plainLines(lines))

/**
 * A flow scalar over several rows (`quote` "'" for single-quoted, "" for plain): each line break of the value is an
 * empty row, a line's leading and trailing blanks would be folded away, so such a value is not written.
 */
export const flowRows = (s: string, pad: string, quote: string): string | undefined => {
  const lines = s.split("\n")
  if (UNSAFE.test(s) || !flowable(lines, quote)) return undefined
  const text = quote === "" ? lines : lines.map((line) => line.replaceAll("'", "''"))
  const last = text.length - 1
  const rows = [quote + at(text, 0)]
  for (let i = 1; i <= last; i++) {
    rows.push("")
    const line = at(text, i)
    if (i === last) rows.push(pad + line + quote)
    else if (line !== "") rows.push(pad + line)
  }
  return rows.join("\n")
}
