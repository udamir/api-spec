// The comments of `parseDocument` (`comments: true`), each placed at the node it belongs to as yaml 2 attaches it
// (and aspec's CLI reads it): `before` a member or item (the lines above it; a collection's leading comment goes to
// its first entry), on the `key` line of a member whose scalar value is on a later line, `after` a node (on its line,
// the lines below it indented deeper than its collection, or the lines that end a nested collection when one of them
// is indented as deep as it). The document's own comments are at the root: `before` its content (followed by an
// empty line, or above `---`) and `after` it. Consecutive comments of one place are one entry.

/* oxlint-disable typescript/no-unsafe-type-assertion -- table rows are read below `size` */
import { attachedEnd, columnOf, isEnd, keepsComments, lineEnd, skipBlanks } from "./ends.ts"
import type { Path, YamlComment } from "../emit/options.ts"
import { BLOCK, BLOCK_SCALAR, EMPTY, NO_VALUE, SEQUENCE, type NodeTable } from "./table.ts"

export type { Path, YamlComment }

export const BEFORE = 0
export const KEY = 1
export const AFTER = 2
const PLACEMENTS = ["before", "key", "after"] as const

/** Where comments go: the document (-1) or a row, and the placement. */
export interface Target {
  readonly row: number
  readonly placement: number
}

const DOCUMENT_BEFORE: Target = { row: -1, placement: BEFORE }
const DOCUMENT_AFTER: Target = { row: -1, placement: AFTER }

/** The first document of a text: its table, its root row and how many rows are its own, where it starts and ends. */
export interface Rows {
  readonly text: string
  readonly table: NodeTable
  readonly root: number
  readonly size: number
  /** The end of the document's `---` (-1: a bare document). */
  readonly marker: number
  /** Where the document ends (comments from there on belong to the next one). */
  readonly until: number
}

const entryStart = (table: NodeTable, row: number): number => {
  const key = table.keyStart[row] as number
  return key === -1 ? (table.start[row] as number) : key
}

/** The last row whose entry (key, or value for an item) starts before `at` (an empty value: at it), or -1. */
const rowBefore = (rows: Rows, at: number): number => {
  let low = 0
  let high = rows.size - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >>> 1
    if (entryStart(rows.table, middle) <= at) {
      found = middle
      low = middle + 1
    } else high = middle - 1
  }
  return found
}

const has = (table: NodeTable, row: number, flag: number): boolean => ((table.flags[row] as number) & flag) !== 0

/** A block collection's indentation (the column of its first entry). */
const indentOf = (rows: Rows, row: number): number => columnOf(rows.text, rows.table.start[row] as number)

/** A collection's first entry, else the node itself, with `placement`. */
const lead = (table: NodeTable, row: number, placement: number): Target => {
  const first = table.first[row] as number
  return first === -1 ? { row, placement } : { row: first, placement: BEFORE }
}

/** A comment after content on its line: after the outermost node that ends there, else with the member before it. */
const trailing = (rows: Rows, at: number, line: number, prev: number): Target => {
  const table = rows.table
  let found = -1
  for (let row = prev; row !== -1; row = table.parent[row] as number) {
    const end = table.end[row] as number
    if (!has(table, row, BLOCK) && end <= at && end >= line) found = row
  }
  if (found !== -1) return { row: found, placement: AFTER }
  if ((table.start[prev] as number) <= at || has(table, prev, BLOCK_SCALAR)) return { row: prev, placement: AFTER }
  return beforeValue(prev)
}

/** A comment between a key and its scalar value on a later line (a collection's goes to its first entry). */
const beforeValue = (row: number): Target => ({ row, placement: KEY })

/** Whether the comment at `at` is one of the lines yaml attaches to the scalar `row` (indented past its parent). */
const attached = (rows: Rows, row: number, parent: number, at: number): boolean => {
  const table = rows.table
  if (has(rows.table, row, BLOCK | BLOCK_SCALAR | NO_VALUE) || !has(table, parent, BLOCK)) return false
  const indent = indentOf(rows, parent)
  return attachedEnd(rows.text, lineEnd(rows.text, table.end[row] as number), indent) > at
}

/** A comment on its own line after the node `prev`. */
const ownLine = (rows: Rows, at: number, prev: number): Target => {
  const table = rows.table
  if ((table.start[prev] as number) > at) return beforeValue(prev)
  const parent = table.parent[prev] as number
  if (has(table, prev, EMPTY) || (parent !== -1 && attached(rows, prev, parent, at)))
    return { row: prev, placement: AFTER }
  if (parent === -1) return DOCUMENT_AFTER
  return between(rows, prev, parent, at)
}

/**
 * A comment after the last line of `prev` in `parent`: before the next entry of the collection it falls in, after
 * a flow collection it is inside, or after a block collection that keeps the lines that end it.
 */
const between = (rows: Rows, prev: number, parent: number, at: number): Target => {
  const { text, table } = rows
  const next = prev + 1 < rows.size ? prev + 1 : -1
  const end = table.end[prev] as number
  const from = has(table, prev, BLOCK_SCALAR) ? end : attachedEnd(text, lineEnd(text, end), indentOf(rows, parent))
  const to = next === -1 ? text.length : entryStart(table, next)
  for (let row = parent; row !== -1; row = table.parent[row] as number) {
    if (next !== -1 && table.parent[next] === row) return { row: next, placement: BEFORE }
    if (keeps(rows, row, at, [from, to])) return { row, placement: AFTER }
  }
  return DOCUMENT_AFTER
}

/** Whether the collection `row` keeps a comment: a flow collection it is inside, a block one that keeps the lines. */
const keeps = (rows: Rows, row: number, at: number, lines: readonly [number, number]): boolean => {
  if (!has(rows.table, row, BLOCK)) return (rows.table.end[row] as number) > at
  const indent = indentOf(rows, row)
  return indent > 0 && keepsComments(rows.text, lines[0], lines[1], indent)
}

/**
 * A comment before the root's content: the document's when it is above `---`, or when an empty line follows the
 * last comment before a bare document's content; else the content's (a collection's first entry).
 */
const prelude = (rows: Rows, at: number): Target => {
  const { text, table, root } = rows
  if (rows.marker !== -1 && at > rows.marker) return lead(table, root, BEFORE)
  return ownedByDocument(text, at, entryStart(table, root)) ? DOCUMENT_BEFORE : lead(table, root, BEFORE)
}

/** Whether the comment lines from `at` to the content at `content` end with an empty line or `---`. */
const ownedByDocument = (text: string, at: number, content: number): boolean => {
  let blank = false
  for (let i = at; i < content; i = lineEnd(text, skipBlanks(text, i))) {
    const first = skipBlanks(text, i)
    const code = text.charCodeAt(first)
    if (code === 0x23) blank = false
    else if (code === 0x0a || code === 0x0d) blank = true
    else return blank || (first === i && isDocumentStart(text, i))
  }
  return blank
}

/** Whether `---` and a blank or line end are at `at`. */
const isDocumentStart = (text: string, at: number): boolean =>
  text.startsWith("---", at) && isEnd(text.charCodeAt(at + 3))

/** Where the comment at `at` goes. */
const place = (rows: Rows, at: number): Target => {
  if (rows.root === -1) return DOCUMENT_BEFORE
  const prev = rowBefore(rows, at)
  if (prev === -1) return prelude(rows, at)
  const line = at - columnOf(rows.text, at)
  const own = skipBlanks(rows.text, line) === at
  return startsNext(rows, prev, at, own ? -1 : line) ?? (own ? ownLine(rows, at, prev) : trailing(rows, at, line, prev))
}

/**
 * A comment before the content of the node after `prev`: of its first child (`-` or `key:` above it), or of the
 * node whose properties or indicator are on the comment's line (`- !!map # c`, with `line` the line's start).
 */
const startsNext = (rows: Rows, prev: number, at: number, line: number): Target | undefined => {
  const table = rows.table
  const next = prev + 1
  if (next >= rows.size || entryStart(table, next) <= at) return undefined
  // on a comment's line, only `prev`'s own key, indicators and properties may come first (not a dropped node)
  if (line !== -1 && entryStart(table, prev) < line && !INDICATORS.test(rows.text.slice(line, at))) return undefined
  return table.parent[next] === prev || (table.end[prev] as number) <= line
    ? { row: next, placement: BEFORE }
    : undefined
}

/** A line's text before a comment that holds only indicators and properties (`- `, `? `, `: `, `!tag`, `&anchor`). */
const INDICATORS = /^[ \t]*(?:(?:[-?:]|[!&][^ \t]*)[ \t]+)*$/

/** Each row's index among its parent's children, counted once for every comment's path. */
const indexes = (table: NodeTable): Int32Array => {
  const index = new Int32Array(table.size)
  const count = new Int32Array(table.size)
  for (let row = 0; row < table.size; row++) {
    const parent = table.parent[row] as number
    if (parent !== -1) index[row] = (count[parent] as number)++
  }
  return index
}

/** The path of a row. */
const pathOf = (table: NodeTable, index: Int32Array, row: number): Path => {
  const path: (string | number)[] = []
  for (let at = row; at !== -1;) {
    const parent = table.parent[at] as number
    if (parent === -1) break
    path.push(has(table, parent, SEQUENCE) ? (index[at] as number) : (table.keys[at] as string))
    at = parent
  }
  return path.toReversed()
}

/** A comment at its place: a row (-1: the document), a placement, the text. */
export interface Placed {
  readonly row: number
  readonly placement: number
  readonly text: string
}

/** The comments (`start`, `end` pairs of offsets) at their places, consecutive ones of a place joined. */
export const placeComments = (rows: Rows, spans: readonly number[]): YamlComment[] => {
  const placed = commentTargets(rows, spans)
  if (placed.length === 0) return []
  const index = indexes(rows.table)
  return placed.map(({ row, placement, text }) => ({
    path: row === -1 ? [] : pathOf(rows.table, index, row),
    placement: PLACEMENTS[placement] as YamlComment["placement"],
    text,
  }))
}

/** The comments at their rows and placements, consecutive ones of a place joined. */
export const commentTargets = (rows: Rows, spans: readonly number[]): Placed[] => {
  const { text, until } = rows
  // yaml keeps one empty line between the comments above the document's content
  const content = rows.root === -1 ? text.length : entryStart(rows.table, rows.root)
  const out: Placed[] = []
  let last: Target | undefined
  let lastEnd = 0
  let body = ""
  for (let i = 0; i < spans.length; i += 2) {
    const start = spans[i] as number
    const end = spans[i + 1] as number
    if (start >= until) break
    const target = place(rows, start)
    const line = text.slice(start + 1, end) || " "
    if (last !== undefined && same(last, target) && onlyBlank(text, lastEnd, start)) {
      body += `${gapOf(text, lastEnd, start, start < content)}\n${line}`
    } else {
      if (last !== undefined) out.push(comment(rows, last, body, lastEnd))
      body = line
    }
    last = target
    lastEnd = end
  }
  if (last !== undefined) out.push(comment(rows, last, body, lastEnd))
  return out
}

/** The empty lines between two comments of one place (one at most above the document's content, as yaml keeps). */
const gapOf = (text: string, from: number, to: number, first: boolean): string => {
  const empty = breaks(text, from, to) - 1
  return "\n".repeat(first ? Math.min(empty, 1) : empty)
}

const same = (a: Target, b: Target): boolean => a.row === b.row && a.placement === b.placement

/**
 * The empty lines (blank to their end) between the end of a comment at `from` and `to`; with `followed`, none unless
 * a line with content comes after them (yaml keeps the empty lines after a collection's comment, not at the end).
 */
const emptyLines = (text: string, from: number, to: number, followed = false): number => {
  let count = 0
  for (let i = lineEnd(text, from); i < to; i = lineEnd(text, i)) {
    const first = skipBlanks(text, i)
    const code = text.charCodeAt(first)
    if (code !== 0x0a && code !== 0x0d) return first < text.length ? count : 0
    count++
  }
  return followed ? 0 : count
}

/** Whether only blanks and line breaks are between `from` and `to`. */
const onlyBlank = (text: string, from: number, to: number): boolean => /^[ \t\r\n]*$/.test(text.slice(from, to))

/** The line breaks between `from` and `to`. */
const breaks = (text: string, from: number, to: number): number => {
  let count = 0
  for (let i = from; i < to; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x0a || (code === 0x0d && text.charCodeAt(i + 1) !== 0x0a)) count++
  }
  return count
}

/** A comment at its place; one above a node keeps a line break for each empty line between it and the node (as yaml's). */
const comment = (rows: Rows, target: Target, text: string, end: number): Placed => {
  const { row, placement } = target
  const before = row !== -1 && placement === BEFORE
  const gap = before
    ? emptyLines(rows.text, end, entryStart(rows.table, row))
    : row !== -1 && placement === AFTER && has(rows.table, row, BLOCK)
      ? emptyLines(rows.text, end, rows.text.length, true)
      : 0
  return { row, placement, text: gap > 0 ? text + "\n".repeat(gap) : text }
}
