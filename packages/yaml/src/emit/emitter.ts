// The writer's walk: containers as frames on an explicit stack (no depth limit), entries written as rows. Notes
// (comments, source spellings, key orders) are looked up beside the walk; a value without notes takes the same path
// as before they existed, with one property read per entry.

import { at } from "./at.ts"
import { commentBlock, headerComment, isBlock, lineComment, ordered, type Note } from "./notes.ts"
import type { Path, Styles } from "./options.ts"
import { padAt } from "./pad.ts"
import { keyText, numberText, stringText } from "./scalar.ts"

/** Keys longer than this are written as explicit keys (`? key`): implicit keys are limited to 1,024 characters. */
const LONG_KEY = 1000
/** From this depth on, the ancestors are kept in a set to find a value that contains itself. */
const CYCLE_DEPTH = 128

/** The `keys` option: the order of a mapping's keys. */
export type KeyOrder = (value: object, path: Path) => readonly string[]

class Frame {
  value: object
  /** A mapping's keys; undefined for a sequence and a `Map`. */
  keys: readonly string[] | undefined
  /** A `Map`'s entries. */
  entries: readonly (readonly [unknown, unknown])[] | undefined
  /** A `Map` member whose key is a collection: its value, written when the key is (`pending`). */
  pending: boolean
  pendingValue: unknown
  length: number
  /** The column of the entries. */
  col: number
  /** The parent's text before this container's first entry (`key:` or `- `), until an entry is written. */
  head: string | undefined
  /** Whether the first entry follows `head` on its row (an item, an explicit key's value). */
  inline: boolean
  index: number
  /** The container's note (its entries' notes, its comment after). */
  note: Note | undefined

  constructor(value: object, keys: readonly string[] | undefined, length: number) {
    this.value = value
    this.keys = keys
    this.entries = undefined
    this.pending = false
    this.pendingValue = undefined
    this.length = length
    this.col = 0
    this.head = undefined
    this.inline = false
    this.index = 0
    this.note = undefined
  }
}

/** An entry of a container (an array item by its index, an object member by its key). */
const entryOf = (container: object, key: string | number): unknown =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every object is read by its own keys
  (container as Readonly<Record<string | number, unknown>>)[key]

const lengthOf = (array: object): number =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an array (Array.isArray)
  (array as readonly unknown[]).length

const frameAt = (stack: readonly Frame[], depth: number): Frame =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- callers pass a depth on the stack
  stack[depth] as Frame

/** The value JSON would write for `value`: the result of its `toJSON` method, if it has one. */
export const toData = (value: unknown, key: string | number): unknown => {
  if (typeof value !== "object" || value === null) return value
  const toJSON = (value as { readonly toJSON?: unknown }).toJSON
  return typeof toJSON === "function" ? (toJSON.call(value, String(key)) as unknown) : value
}

export const skipped = (value: unknown): boolean => {
  const type = typeof value
  return type === "undefined" || type === "function" || type === "symbol"
}

/** The key of the entry `frame` is at (a `Map`'s scalar key as its text, a collection key as the entry's index). */
const entryKey = (frame: Frame): string | number => {
  if (frame.keys !== undefined) return at(frame.keys, frame.index - 1)
  return keyName(frame.entries?.[frame.index - 1]?.[0]) ?? frame.index - 1
}

/** A `Map` key's name in a JSON pointer or for `toJSON`: a scalar's text; undefined for a collection. */
const keyName = (key: unknown): string | undefined => {
  if (typeof key === "string") return key
  if (typeof key === "number" || typeof key === "boolean" || typeof key === "bigint") return String(key)
  return key === null ? "null" : undefined
}

/** The JSON pointer of the value at `depth` (the entry each frame above it is at). */
const pointer = (stack: readonly Frame[], depth: number): string => {
  let path = ""
  for (let level = 0; level < depth; level++) {
    const key = String(entryKey(frameAt(stack, level)))
    path += `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
  }
  return path
}

const remember = (ancestors: Set<object>, stack: readonly Frame[], depth: number): void => {
  const value = frameAt(stack, depth).value
  if (ancestors.has(value))
    throw new TypeError(`@api-spec/yaml: stringify met a value that contains itself at ${pointer(stack, depth)}`)
  ancestors.add(value)
}

/** A value that is neither a string nor a container: a number, a boolean, null; undefined and the like as null. */
export const primitiveText = (value: unknown): string => {
  if (typeof value === "number") return numberText(value)
  if (typeof value === "boolean") return value ? "true" : "false"
  if (typeof value === "bigint") throw new TypeError("@api-spec/yaml: stringify cannot write a BigInt")
  return "null"
}

/** A scalar other than a string; undefined for a container. */
const scalarText = (value: unknown): string | undefined =>
  typeof value === "object" && value !== null ? undefined : primitiveText(value)

/** The text of a value that is not a container, at `col`. */
const leafText = (value: unknown, styles: Styles, col: number): string =>
  typeof value === "string" ? stringText(value, styles, padAt(col + styles.indent), styles.digit) : primitiveText(value)

export const emptyText = (value: object): string => (Array.isArray(value) ? "[]" : "{}")

/** A `Map`'s entries, or undefined for any other object. */
const entriesOf = (value: object): (readonly [unknown, unknown])[] | undefined =>
  value instanceof Map ? [...(value as Map<unknown, unknown>)] : undefined

export class Emitter {
  out = ""
  readonly stack: Frame[] = []
  top = -1
  /** The ancestors of the current entry, once a depth of CYCLE_DEPTH was reached. */
  ancestors: Set<object> | undefined = undefined
  readonly styles: Styles
  readonly order: KeyOrder | undefined
  /** The note of the container `open` opens next (set just before the call). */
  opening: Note | undefined = undefined
  /** The path of the container being opened, kept only for `order`. */
  readonly path: (string | number)[] = []

  constructor(styles: Styles, order: KeyOrder | undefined) {
    this.styles = styles
    this.order = order
  }

  /** A scalar's text; undefined for a container. */
  scalar(value: unknown, col: number): string | undefined {
    if (typeof value === "string")
      return stringText(value, this.styles, padAt(col + this.styles.indent), this.styles.digit)
    return scalarText(value)
  }

  /** A mapping's keys in the order they are written. */
  keysOf(value: object, note: Note | undefined): readonly string[] {
    const own = note?.order ?? Object.keys(value)
    const order = this.order
    return order === undefined ? own : ordered(own, order(value, this.path))
  }

  /** An object's keys in the order they are written; undefined for an array. */
  objectKeys(value: object, note: Note | undefined): readonly string[] | undefined {
    if (Array.isArray(value)) return undefined
    return note === undefined && this.order === undefined ? Object.keys(value) : this.keysOf(value, note)
  }

  /** The path of the container opened at `top` (the entries the frames above it are at). */
  track(top: number): void {
    const path = this.path
    path.length = top
    if (top > 0) path[top - 1] = entryKey(frameAt(this.stack, top - 1))
  }

  /** Opens a non-empty container; false for an empty one. */
  open(value: object, col: number, head: string, inline: boolean): boolean {
    const note = this.opening
    this.opening = undefined
    if (this.order !== undefined) this.track(this.top + 1)
    const entries = entriesOf(value)
    const keys = entries === undefined ? this.objectKeys(value, note) : undefined
    const length = keys?.length ?? entries?.length ?? lengthOf(value)
    if (length === 0) return false
    const frame = this.push(value, keys, length)
    frame.entries = entries
    frame.col = col
    frame.head = head
    frame.inline = inline
    frame.note = note
    if (this.top >= CYCLE_DEPTH) this.enter()
    return true
  }

  /** The frame of a container opened on top of the stack (frames are reused per depth). */
  push(value: object, keys: readonly string[] | undefined, length: number): Frame {
    const top = ++this.top
    let frame = this.stack[top]
    if (frame === undefined) this.stack.push((frame = new Frame(value, keys, length)))
    else {
      frame.value = value
      frame.keys = keys
      frame.length = length
      frame.index = 0
    }
    return frame
  }

  /** Keeps the ancestors in a set from CYCLE_DEPTH on: all of them when that depth is first reached. */
  enter(): void {
    let ancestors = this.ancestors
    if (ancestors === undefined) {
      ancestors = this.ancestors = new Set()
      for (let depth = 0; depth < this.top; depth++) remember(ancestors, this.stack, depth)
    }
    remember(ancestors, this.stack, this.top)
  }

  close(frame: Frame): void {
    if (frame.head !== undefined) this.out += `${frame.head}${frame.inline ? "" : " "}${emptyText(frame.value)}\n`
    const after = frame.note?.after
    if (after !== undefined && this.top > 0) this.out += `${commentBlock(after, padAt(frame.col))}\n`
    this.ancestors?.delete(frame.value)
    this.top--
  }

  /** The text before an entry of `frame`: the parent's head before the first one, else the indentation. */
  lead(frame: Frame): string {
    const head = frame.head
    if (head === undefined) return padAt(frame.col)
    frame.head = undefined
    return frame.inline ? head : `${head}\n${padAt(frame.col)}`
  }

  /** The text before an entry with a comment `before` on the rows above it (yaml puts it after an item's `- `). */
  noted(frame: Frame, before: string | undefined): string {
    if (before === undefined) return this.lead(frame)
    const pad = padAt(frame.col)
    const block = commentBlock(before, pad)
    const head = frame.head
    if (head === undefined) return `${block}\n${pad}`
    frame.head = undefined
    return frame.inline ? `${head}${block.trimStart()}\n${pad}` : `${head}\n${block}\n${pad}`
  }

  /** A value after `head` on the same row (`- `, `: `); a container's first entry continues the row. */
  inlineValue(value: unknown, head: string, col: number): void {
    const text = this.scalar(value, col)
    if (text !== undefined) this.out += `${head}${text}\n`
    else if (typeof value === "object" && value !== null && !this.open(value, col + 2, head, true))
      this.out += `${head}${emptyText(value)}\n`
  }

  /** A member's value after `head` (`key:`); a container's entries go on the rows under it. */
  memberValue(value: unknown, head: string, col: number): void {
    const text = this.scalar(value, col)
    if (text !== undefined) this.out += `${head} ${text}\n`
    else if (typeof value === "object" && value !== null && !this.open(value, col + this.styles.indent, head, false))
      this.out += `${head} ${emptyText(value)}\n`
  }

  item(frame: Frame): void {
    const index = frame.index++
    const value = toData(entryOf(frame.value, index), index)
    const note = frame.note?.entries?.get(String(index))
    if (note === undefined) this.inlineValue(value, `${this.lead(frame)}- `, frame.col)
    else this.notedItem(value, `${this.noted(frame, joinedBefore(note))}- `, frame.col, note)
  }

  member(frame: Frame, keys: readonly string[]): void {
    const key = at(keys, frame.index++)
    const value = toData(entryOf(frame.value, key), key)
    if (skipped(value)) return
    const note = frame.note?.entries?.get(key)
    const text = keyText(key, this.styles)
    const lead = note === undefined ? this.lead(frame) : this.noted(frame, note.before)
    if (text.length > LONG_KEY) {
      this.out += `${lead}? ${text}\n`
      if (note === undefined) this.inlineValue(value, `${padAt(frame.col)}: `, frame.col)
      else this.notedItem(value, `${padAt(frame.col)}: `, frame.col, note)
    } else if (note === undefined) this.memberValue(value, `${lead}${text}:`, frame.col)
    else this.notedMember(value, `${lead}${text}:`, frame.col, note)
  }

  /**
   * A `Map` member: a string key as an object's, another scalar key as its plain text (`1`, `true`, `null`), a
   * collection key as an explicit key (`? `) whose value is written when the key is (`pending`).
   */
  mapMember(frame: Frame, entries: readonly (readonly [unknown, unknown])[]): void {
    const index = frame.index++
    const entry = at(entries, index)
    const key = toData(entry[0], "")
    const value = toData(entry[1], keyName(key) ?? index)
    if (skipped(value)) return
    const lead = this.lead(frame)
    if (typeof key === "object" && key !== null) {
      frame.pending = true
      frame.pendingValue = value
      return this.inlineValue(key, `${lead}? `, frame.col)
    }
    const text = typeof key === "string" ? keyText(key, this.styles) : primitiveText(key)
    if (text.length <= LONG_KEY) return this.memberValue(value, `${lead}${text}:`, frame.col)
    this.out += `${lead}? ${text}\n`
    this.inlineValue(value, `${padAt(frame.col)}: `, frame.col)
  }

  /** The value of a `Map` member whose collection key was written. */
  pendingValue(frame: Frame): void {
    frame.pending = false
    const value = frame.pendingValue
    frame.pendingValue = undefined
    this.inlineValue(value, `${padAt(frame.col)}: `, frame.col)
  }

  /** A row with a comment after it (on the row, or on the rows below at `pad`). */
  ended(row: string, after: string | undefined, pad: string): void {
    this.out += `${after === undefined ? row : lineComment(row, after, pad)}\n`
  }

  /** An item's value with a note after `head` (`- `, an explicit key's `: `): its comment after, a scalar's spelling. */
  notedItem(value: unknown, head: string, col: number, note: Note): void {
    const inner = col + 2
    const after = note.after
    if (typeof value === "object" && value !== null) {
      this.opening = note
      if (!this.open(value, inner, head, true)) this.ended(head + emptyText(value), after, padAt(inner))
      return
    }
    const text = note.spelling ?? leafText(value, this.styles, col)
    const shown = commentedBlock(text, after)
    this.out += `${head}${shown === text && after !== undefined ? lineComment(text, after, padAt(inner)) : shown}\n`
  }

  /**
   * A member's value with a note after `head` (`key:`): its `lead` comment on the rows below the key (the value
   * follows on a row of its own), its comment after, a scalar's spelling.
   */
  notedMember(value: unknown, head: string, col: number, note: Note): void {
    const inner = col + this.styles.indent
    const pad = padAt(inner)
    const { lead, after } = note
    const top = lead === undefined ? head : `${head}\n${commentBlock(lead, pad)}`
    if (typeof value === "object" && value !== null) {
      const empty = `${lead === undefined ? `${head} ` : `${top}\n${pad}`}${emptyText(value)}`
      this.opening = note
      if (!this.open(value, inner, top, false)) this.ended(empty, after, pad)
      return
    }
    const text = note.spelling ?? leafText(value, this.styles, col)
    const shown = commentedBlock(text, after)
    const row = shown === "" ? top : lead === undefined ? `${head} ${shown}` : `${top}\n${pad}${shown}`
    this.ended(row, shown === text ? after : undefined, pad)
  }

  run(root: object, note: Note | undefined): string {
    this.opening = note
    if (!this.open(root, 0, "", true)) return `${emptyText(root)}\n`
    while (this.top >= 0) {
      const frame = frameAt(this.stack, this.top)
      if (frame.pending) this.pendingValue(frame)
      else if (frame.index >= frame.length) this.close(frame)
      else if (frame.keys !== undefined) this.member(frame, frame.keys)
      else if (frame.entries === undefined) this.item(frame)
      else this.mapMember(frame, frame.entries)
    }
    return this.out
  }
}

/** A block scalar's text with the comment after it in its header; any other text as it is. */
const commentedBlock = (text: string, after: string | undefined): string =>
  after !== undefined && isBlock(text) ? headerComment(text, after) : text

/** An item's comments above it (a comment between `-` and its value goes there too, as yaml writes it). */
const joinedBefore = (note: Note): string | undefined => {
  const { before, lead } = note
  return lead === undefined || before === undefined ? (before ?? lead) : `${before}\n${lead}`
}
