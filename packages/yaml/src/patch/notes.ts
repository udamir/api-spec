// The notes `patch` keeps from the text: each comment at the node it belongs to (so it moves with that node), the
// source spelling of null, boolean and number scalars that are written back as spelled, and the source order of a
// mapping whose keys JavaScript would reorder (integer-like keys). One pass over the node table, no recursion.

/* oxlint-disable typescript/no-unsafe-type-assertion -- table rows are read below `size`; a row's value is its parent's entry */
import { AFTER, KEY, type Placed, type Rows } from "../document/comments.ts"
import { BLOCK, NO_VALUE, SEQUENCE, type NodeTable } from "../document/node-table.ts"
import { Note, type Field } from "../emit/notes.ts"
import { spellingOf } from "./spelling.ts"

/** An integer-like key: JavaScript orders such keys of an object first, in numeric order. */
export const isIndexKey = (key: string): boolean => {
  const first = key.charCodeAt(0)
  return first >= 0x30 && first <= 0x39 && /^(?:0|[1-9][0-9]{0,9})$/.test(key) && Number(key) < 4294967295
}

const isSequence = (table: NodeTable, row: number): boolean => ((table.flags[row] as number) & SEQUENCE) !== 0

/** The notes of a document's nodes by row, created with the notes of their ancestors when first needed. */
class Notes {
  readonly table: NodeTable
  readonly size: number
  readonly rows = new Map<number, Note>()
  readonly root = new Note()
  /** The last row whose index was counted in each parent, and its index (rows are asked for in text order). */
  readonly #counted = new Map<number, [number, number]>()
  /** The data value of rows looked up (an ancestor's is kept for the next lookup). */
  readonly values = new Map<number, unknown>()

  constructor(table: NodeTable, size: number, rootRow: number, data: unknown) {
    this.table = table
    this.size = size
    if (rootRow !== -1) {
      this.rows.set(rootRow, this.root)
      this.values.set(rootRow, data)
    }
  }

  /** A row's index among its parent's children: counted on from the last row asked for in that parent. */
  index(row: number): number {
    const table = this.table
    const parent = table.parent[row] as number
    const last = this.#counted.get(parent)
    let [at, index] = last !== undefined && last[0] <= row ? last : [table.first[parent] as number, 0]
    for (; at !== row; at = table.next[at] as number) index++
    this.#counted.set(parent, [row, index])
    return index
  }

  segment(row: number): string {
    const parent = this.table.parent[row] as number
    return isSequence(this.table, parent) ? String(this.index(row)) : (this.table.keys[row] as string)
  }

  /** The row's chain of ancestors up to the nearest one in `known` (that one last). */
  chain(row: number, known: ReadonlyMap<number, unknown>): number[] {
    const chain: number[] = []
    for (let at = row; !known.has(at); at = this.table.parent[at] as number) chain.push(at)
    return chain
  }

  /** The note of `row`; the notes of its ancestors are created on the way (from the nearest existing one down). */
  of(row: number): Note {
    const chain = this.chain(row, this.rows)
    const top = chain.length === 0 ? row : (this.table.parent[chain.at(-1) as number] as number)
    let note = this.rows.get(top) as Note
    for (let i = chain.length - 1; i >= 0; i--) {
      const child = chain[i] as number
      note = note.entry(this.segment(child))
      this.rows.set(child, note)
    }
    return note
  }

  /** The data value of `row` (its ancestors' are looked up once). */
  value(row: number): unknown {
    const chain = this.chain(row, this.values)
    const top = chain.length === 0 ? row : (this.table.parent[chain.at(-1) as number] as number)
    let value = this.values.get(top)
    for (let i = chain.length - 1; i >= 0; i--) {
      const child = chain[i] as number
      const parent = this.table.parent[child] as number
      const container = value as Record<string | number, unknown>
      value = isSequence(this.table, parent)
        ? container[this.index(child)]
        : container[this.table.keys[child] as string]
      this.values.set(child, value)
    }
    return value
  }
}

/** The words written back as they are spelled, besides `~` and an empty value. */
const WORDS = ["Null", "NULL", "True", "TRUE", "False", "FALSE"]

/** Whether one of WORDS is at `start` and ends at `end`. */
const isWord = (text: string, start: number, end: number): boolean => {
  for (let i = 0; i < WORDS.length; i++) {
    const word = WORDS[i] as string
    if (word.length === end - start && text.startsWith(word, start)) return true
  }
  return false
}

/** Whether `text` from `start` to `end` is a decimal fraction ending in `0` (`1.0`, `.50`, `-2.10`). */
const isFraction = (text: string, start: number, end: number): boolean => {
  if (text.charCodeAt(end - 1) !== 0x30) return false
  let dot = false
  for (let i = start; i < end; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x2e && !dot) dot = true
    else if ((code < 0x30 || code > 0x39) && !(i === start && (code === 0x2b || code === 0x2d))) return false
  }
  return dot
}

/** Whether a scalar's source is a spelling that may be written back (the value decides): checked without slicing it. */
const mayBeSpelled = (text: string, start: number, end: number): boolean => {
  if (end - start <= 1) return start === end || text.charCodeAt(start) === 0x7e
  const first = text.charCodeAt(start)
  if (first === 0x4e || first === 0x54 || first === 0x46) return isWord(text, start, end)
  return isFraction(text, start, end)
}

/** Whether an object holds a mapping's keys in their source order: integer-like keys first, ascending. */
const inObjectOrder = (table: NodeTable, row: number): boolean => {
  let last = -1
  for (let child = table.first[row] as number; child !== -1; child = table.next[child] as number) {
    const key = table.keys[child] as string
    if (!isIndexKey(key)) last = Infinity
    else if (Number(key) > last) last = Number(key)
    else return false
  }
  return true
}

const keysOf = (table: NodeTable, row: number): string[] => {
  const keys: string[] = []
  for (let child = table.first[row] as number; child !== -1; child = table.next[child] as number)
    keys.push(table.keys[child] as string)
  return keys
}

/** The source spellings of untouched scalars and the key order of mappings with integer-like keys, in one pass. */
const scan = (notes: Notes, rows: Rows): void => {
  const { table, root, size, text } = rows
  const ordered = new Set<number>()
  for (let row = root; row < size; row++) {
    const parent = table.parent[row] as number
    if (parent !== -1 && !isSequence(table, parent) && isIndexKey(table.keys[row] as string)) ordered.add(parent)
    const start = table.start[row] as number
    const end = table.end[row] as number
    if (((table.flags[row] as number) & NO_VALUE) !== 0 || !mayBeSpelled(text, start, end)) continue
    const spelling = spellingOf(notes.value(row), text.slice(start, end))
    if (spelling !== undefined) notes.of(row).spelling = spelling
  }
  for (const row of ordered) if (!inObjectOrder(table, row)) notes.of(row).order = keysOf(table, row)
}

/** The root's note field for a comment of the document (`row` -1) or of the root's content. */
const rootField = (row: number, placement: number): Field => {
  if (placement === AFTER) return row === -1 ? "trail" : "after"
  return row === -1 ? "before" : "lead"
}

/**
 * Where a comment is kept: on a member's value when it is between the key and the value (`key` placement: only
 * a member's value starts after its entry) or above the first entry of a block collection that is a member's value
 * (it stays at the top of that collection), else where `parseDocument` places it.
 */
const where = (rows: Rows, row: number, placement: number): [number, Field] => {
  const table = rows.table
  const parent = table.parent[row] as number
  if (placement === AFTER) return [row, "after"]
  if (placement === KEY) return [row, "lead"]
  return leads(table, rows.root, row, parent) ? [parent, "lead"] : [row, "before"]
}

const attach = (notes: Notes, rows: Rows, comment: Placed): void => {
  const { row, placement, text } = comment
  if (row === -1 || row === rows.root) return notes.root.add(rootField(row, placement), text)
  const [target, field] = where(rows, row, placement)
  notes.of(target).add(field, text)
}

/** Whether `row` is the first entry of a block collection that is a mapping member's value. */
const leads = (table: NodeTable, root: number, row: number, parent: number): boolean => {
  if (parent === root || table.first[parent] !== row || ((table.flags[parent] as number) & BLOCK) === 0) return false
  return ((table.flags[table.parent[parent] as number] as number) & SEQUENCE) === 0
}

/** The root note of a document read for `patch`. */
export const notesFrom = (data: unknown, rows: Rows, comments: readonly Placed[]): Note => {
  const notes = new Notes(rows.table, rows.size, rows.root, data)
  if (rows.root !== -1) scan(notes, rows)
  for (const comment of comments) attach(notes, rows, comment)
  return notes.root
}
