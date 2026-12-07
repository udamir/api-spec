// One structural scan of a text that `JSON.parse` accepted: node offsets in flat arrays, member keys, duplicate keys
// and the `$ref` flag (design P5, P6; review R-41: duplicate keys need the full scan, so it is always done).

import { itemAt } from "@api-spec/lint-core"

/** Node kinds of the scan. */
export const NODE = { SCALAR: 0, OBJECT: 1, ARRAY: 2 } as const

const QUOTE = 34
const BACKSLASH = 92

const isSpace = (code: number): boolean => code === 32 || code === 10 || code === 13 || code === 9
const isDelimiter = (code: number): boolean => code === 44 || code === 125 || code === 93 || isSpace(code)

/** Fields of a node, `STRIDE` numbers per node in one typed array (nodes are numbered in text order). */
const FIELD = { KIND: 0, START: 1, END: 2, PARENT: 3, KEY_START: 4, KEY_END: 5, NEXT: 6 } as const
const STRIDE = 7

/**
 * The scanned tree. A node's descendants follow it, so its first child is the next node and a child's next sibling
 * is the node after the child's subtree (`next`).
 */
export class JsonTree {
  #data: Int32Array
  size = 0
  /** Keys of members, `""` for other nodes. */
  readonly key: string[] = []
  /** Members whose key repeats the key of an earlier member of the same object, in text order. */
  readonly duplicates: number[] = []
  hasRefs = false
  hasMergeKey = false
  /** The deepest nesting of objects and arrays (1 for a flat root). */
  depth = 0

  constructor(capacity: number) {
    this.#data = new Int32Array(Math.max(16, capacity) * STRIDE)
  }

  add(kind: number, start: number, parent: number): number {
    const id = this.size++
    if (this.size * STRIDE > this.#data.length) {
      const grown = new Int32Array(this.#data.length * 2)
      grown.set(this.#data)
      this.#data = grown
    }
    const at = id * STRIDE
    const data = this.#data
    data[at] = kind
    data[at + FIELD.START] = start
    data[at + FIELD.PARENT] = parent
    data[at + FIELD.KEY_START] = -1
    data[at + FIELD.KEY_END] = -1
    this.key.push("")
    return id
  }

  /** Sets where a node ends and the node after its subtree. */
  close(id: number, end: number): void {
    this.#data[id * STRIDE + FIELD.END] = end
    this.#data[id * STRIDE + FIELD.NEXT] = this.size
  }

  setKey(id: number, start: number, end: number, key: string): void {
    this.#data[id * STRIDE + FIELD.KEY_START] = start
    this.#data[id * STRIDE + FIELD.KEY_END] = end
    this.key[id] = key
  }

  #get(id: number, field: number): number {
    return itemAt(this.#data, id * STRIDE + field)
  }

  kind(id: number): number {
    return this.#get(id, FIELD.KIND)
  }

  start(id: number): number {
    return this.#get(id, FIELD.START)
  }

  /** Offset after the token, or after the closing bracket of a container. */
  end(id: number): number {
    return this.#get(id, FIELD.END)
  }

  parent(id: number): number {
    return this.#get(id, FIELD.PARENT)
  }

  keyStart(id: number): number {
    return this.#get(id, FIELD.KEY_START)
  }

  /** Offset after the closing quote of the member's key; -1 for array items and the root. */
  keyEnd(id: number): number {
    return this.#get(id, FIELD.KEY_END)
  }

  /** The node after the subtree of `id`. */
  next(id: number): number {
    return this.#get(id, FIELD.NEXT)
  }
}

/** Offset after the closing quote of the string that starts at `at`. */
const stringEnd = (text: string, at: number): number => {
  let from = at + 1
  for (;;) {
    const quote = text.indexOf('"', from)
    let slashes = 0
    while (text.charCodeAt(quote - 1 - slashes) === BACKSLASH) slashes++
    if (slashes % 2 === 0) return quote + 1
    from = quote + 1
  }
}

const decodeKey = (text: string, start: number, end: number): string => {
  const raw = text.slice(start + 1, end - 1)
  return raw.includes("\\") ? String(JSON.parse(text.slice(start, end))) : raw
}

/** Keys of the object being scanned: a short list searched linearly, a set once it grows. */
class SeenKeys {
  readonly #keys: string[] = []
  #count = 0
  #set: Set<string> | undefined

  clear(): void {
    this.#count = 0
    this.#set = undefined
  }

  /** True when `key` was seen; otherwise records it. */
  repeats(key: string): boolean {
    const set = this.#set
    if (set !== undefined) {
      if (set.has(key)) return true
      set.add(key)
      return false
    }
    const keys = this.#keys
    for (let i = 0; i < this.#count; i++) if (keys[i] === key) return true
    keys[this.#count++] = key
    if (this.#count > 16) this.#set = new Set(keys.slice(0, this.#count))
    return false
  }
}

class Scanner {
  readonly tree: JsonTree
  readonly #text: string
  readonly #seen: SeenKeys[] = []
  #at = 0

  constructor(text: string) {
    this.#text = text
    this.tree = new JsonTree(text.length >> 4)
  }

  #skip(): void {
    while (isSpace(this.#text.charCodeAt(this.#at))) this.#at++
  }

  value(parent: number, depth: number): number {
    this.#skip()
    const at = this.#at
    const code = this.#text.charCodeAt(at)
    if (code === 123) return this.#container(NODE.OBJECT, parent, depth)
    if (code === 91) return this.#container(NODE.ARRAY, parent, depth)
    const id = this.tree.add(NODE.SCALAR, at, parent)
    this.#at = code === QUOTE ? stringEnd(this.#text, at) : this.#literalEnd(at)
    this.tree.close(id, this.#at)
    return id
  }

  #literalEnd(at: number): number {
    let end = at + 1
    while (end < this.#text.length && !isDelimiter(this.#text.charCodeAt(end))) end++
    return end
  }

  #container(kind: number, parent: number, depth: number): number {
    const id = this.tree.add(kind, this.#at, parent)
    if (depth >= this.tree.depth) this.tree.depth = depth + 1
    const close = kind === NODE.OBJECT ? 125 : 93
    this.#at++
    this.#skip()
    if (kind === NODE.OBJECT) this.#seenAt(depth).clear()
    while (this.#text.charCodeAt(this.#at) !== close) {
      if (kind === NODE.OBJECT) this.#member(id, depth)
      else this.value(id, depth + 1)
      this.#skip()
      if (this.#text.charCodeAt(this.#at) === 44) this.#at++
      this.#skip()
    }
    this.#at++
    this.tree.close(id, this.#at)
    return id
  }

  #member(object: number, depth: number): void {
    const text = this.#text
    const keyStart = this.#at
    const keyEnd = stringEnd(text, keyStart)
    const key = decodeKey(text, keyStart, keyEnd)
    this.#at = text.indexOf(":", keyEnd) + 1
    const tree = this.tree
    // the member's node is the next one; duplicates are recorded before its value, in Spectral's order
    if (this.#seenAt(depth).repeats(key)) tree.duplicates.push(tree.size)
    if (key === "$ref") tree.hasRefs = true
    else if (key === "<<") tree.hasMergeKey = true
    tree.setKey(this.value(object, depth + 1), keyStart, keyEnd, key)
  }

  #seenAt(depth: number): SeenKeys {
    let seen = this.#seen[depth]
    if (seen === undefined) {
      seen = new SeenKeys()
      this.#seen[depth] = seen
    }
    return seen
  }
}

/** Scans a text that `JSON.parse` accepted. */
export const scanJson = (text: string): JsonTree => {
  const scanner = new Scanner(text)
  scanner.value(-1, 0)
  return scanner.tree
}
