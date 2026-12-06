// `stringify`: a value as a YAML document in block style, on an explicit stack (no depth limit). The data model is
// JSON's: an object is a mapping of its own enumerable string keys in their order, `toJSON` is called, a member whose
// value is undefined, a function or a symbol is left out and such an item is null; numbers that JSON cannot write are
// `.inf`, `-.inf`, `.nan`. An object met twice is written twice; one that contains itself throws a TypeError.

import { resolve, type StringifyOptions, type Styles } from "./options.ts"
import { at } from "./at.ts"
import { padAt } from "./pad.ts"
import { keyText, numberText, stringText } from "./scalar.ts"

/** Keys longer than this are written as explicit keys (`? key`): implicit keys are limited to 1,024 characters. */
const LONG_KEY = 1000
/** From this depth on, the ancestors are kept in a set to find a value that contains itself. */
const CYCLE_DEPTH = 128

class Frame {
  value: object
  /** A mapping's keys; undefined for a sequence. */
  keys: readonly string[] | undefined
  length: number
  /** The column of the entries. */
  col: number
  /** The parent's text before this container's first entry (`key:` or `- `), until an entry is written. */
  head: string | undefined
  /** Whether the first entry follows `head` on its row (an item, an explicit key's value). */
  inline: boolean
  index: number

  constructor(value: object, keys: readonly string[] | undefined, length: number) {
    this.value = value
    this.keys = keys
    this.length = length
    this.col = 0
    this.head = undefined
    this.inline = false
    this.index = 0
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
const toData = (value: unknown, key: string | number): unknown => {
  if (typeof value !== "object" || value === null) return value
  const toJSON = (value as { readonly toJSON?: unknown }).toJSON
  return typeof toJSON === "function" ? (toJSON.call(value, String(key)) as unknown) : value
}

const skipped = (value: unknown): boolean => {
  const type = typeof value
  return type === "undefined" || type === "function" || type === "symbol"
}

/** The JSON pointer of the value at `depth` (the entry each frame above it is at). */
const pointer = (stack: readonly Frame[], depth: number): string => {
  let path = ""
  for (let level = 0; level < depth; level++) {
    const frame = frameAt(stack, level)
    const key = frame.keys === undefined ? String(frame.index - 1) : at(frame.keys, frame.index - 1)
    path += `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
  }
  return path
}

const remember = (ancestors: Set<object>, stack: readonly Frame[], depth: number): void => {
  const value = frameAt(stack, depth).value
  if (ancestors.has(value))
    throw new TypeError(`@aspec/yaml: stringify met a value that contains itself at ${pointer(stack, depth)}`)
  ancestors.add(value)
}

/** A value that is neither a string nor a container: a number, a boolean, null; undefined and the like as null. */
const primitiveText = (value: unknown): string => {
  if (typeof value === "number") return numberText(value)
  if (typeof value === "boolean") return value ? "true" : "false"
  if (typeof value === "bigint") throw new TypeError("@aspec/yaml: stringify cannot write a BigInt")
  return "null"
}

/** A scalar other than a string; undefined for a container. */
const scalarText = (value: unknown): string | undefined =>
  typeof value === "object" && value !== null ? undefined : primitiveText(value)

const emptyText = (value: object): string => (Array.isArray(value) ? "[]" : "{}")

class Emitter {
  out = ""
  readonly stack: Frame[] = []
  top = -1
  /** The ancestors of the current entry, once a depth of CYCLE_DEPTH was reached. */
  ancestors: Set<object> | undefined = undefined
  readonly styles: Styles

  constructor(styles: Styles) {
    this.styles = styles
  }

  /** A scalar's text; undefined for a container. */
  scalar(value: unknown, col: number): string | undefined {
    if (typeof value === "string")
      return stringText(value, this.styles, padAt(col + this.styles.indent), this.styles.digit)
    return scalarText(value)
  }

  /** Opens a non-empty container; false for an empty one. */
  open(value: object, col: number, head: string, inline: boolean): boolean {
    const keys = Array.isArray(value) ? undefined : Object.keys(value)
    const length = keys === undefined ? lengthOf(value) : keys.length
    if (length === 0) return false
    const top = ++this.top
    let frame = this.stack[top]
    if (frame === undefined) this.stack.push((frame = new Frame(value, keys, length)))
    else {
      frame.value = value
      frame.keys = keys
      frame.length = length
      frame.index = 0
    }
    frame.col = col
    frame.head = head
    frame.inline = inline
    if (top >= CYCLE_DEPTH) this.enter()
    return true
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
    this.inlineValue(toData(entryOf(frame.value, index), index), `${this.lead(frame)}- `, frame.col)
  }

  member(frame: Frame, keys: readonly string[]): void {
    const key = at(keys, frame.index++)
    const value = toData(entryOf(frame.value, key), key)
    if (skipped(value)) return
    const text = keyText(key, this.styles)
    if (text.length <= LONG_KEY) this.memberValue(value, `${this.lead(frame)}${text}:`, frame.col)
    else {
      this.out += `${this.lead(frame)}? ${text}\n`
      this.inlineValue(value, `${padAt(frame.col)}: `, frame.col)
    }
  }

  run(root: object): string {
    if (!this.open(root, 0, "", true)) return `${emptyText(root)}\n`
    while (this.top >= 0) {
      const frame = frameAt(this.stack, this.top)
      if (frame.index >= frame.length) this.close(frame)
      else if (frame.keys === undefined) this.item(frame)
      else this.member(frame, frame.keys)
    }
    return this.out
  }
}

/**
 * `value` as a YAML document: block style, keys in the value's order, `{}` and `[]` for empty collections, strings
 * in the styles of `options` (by default plain where every YAML 1.1 and 1.2 reader reads them back unchanged, else
 * double-quoted; literal blocks for multi-line strings), one final line break. No depth limit. The data model is
 * JSON's (`toJSON` called; members that are undefined, functions or symbols left out, such items written as null);
 * NaN and the infinities are `.nan`, `.inf`, `-.inf`; an object met twice is written twice. Throws a TypeError for a
 * value that contains itself, a BigInt, a root that is undefined, a function or a symbol, or an invalid option.
 */
export function stringify(value: unknown, options?: StringifyOptions): string {
  const styles = resolve(options ?? {})
  const root = toData(value, "")
  if (typeof root === "string") return `${stringText(root, styles, styles.pad, "")}\n`
  if (skipped(root)) throw new TypeError(`@aspec/yaml: stringify cannot write ${typeof root}`)
  if (typeof root !== "object" || root === null) return `${primitiveText(root)}\n`
  return new Emitter(styles).run(root)
}
