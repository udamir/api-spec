// The node table of `parseDocument`: one row per node of the data (the root, every kept mapping member and sequence
// item) in document order, in parallel typed arrays: its span, its key's span, its first child and next sibling, and
// its parent, its kind, and for an alias the row of the anchored node. A path is looked up by walking the rows from the root; a container that
// is searched often and holds many children gets a key index built on first use.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the row arrays are read below `size` */
/** A node without a value of its own (a key with no `:`): its value span is its key's. */
export const NO_VALUE = 1
/** The node is a sequence (its children are items). */
export const SEQUENCE = 2
/** The node is an alias (its children are the anchored node's). */
export const ALIAS = 4
/** The node is a block collection. */
export const BLOCK = 8
/** The node is an empty value (after `:` or `-`, with nothing or only properties). */
export const EMPTY = 16
/** The node is a block scalar. */
export const BLOCK_SCALAR = 32

const INITIAL = 64
/** Children of a container above which a looked-up container gets an index. */
const INDEX_AT = 8

const grown = (array: Int32Array<ArrayBuffer>): Int32Array<ArrayBuffer> => {
  const next = new Int32Array(array.length * 2)
  next.set(array)
  return next
}

export class NodeTable {
  start = new Int32Array(INITIAL)
  end = new Int32Array(INITIAL)
  keyStart = new Int32Array(INITIAL)
  keyEnd = new Int32Array(INITIAL)
  first = new Int32Array(INITIAL)
  next = new Int32Array(INITIAL)
  flags = new Int32Array(INITIAL)
  parent = new Int32Array(INITIAL)
  readonly keys: (string | undefined)[] = []
  /** With `maps`: the id of each member's key (rows of equal keys have equal ids). */
  readonly ids: (string | undefined)[] = []
  size = 0
  /** The tag of each row whose node has one, as resolved. */
  tags: Map<number, string> | undefined = undefined
  /** The anchored row of each alias row. */
  targets: Map<number, number> | undefined = undefined
  #indexes: Map<number, Map<string, number> | number[]> | undefined = undefined

  /** Adds `flag` to a row's kind. */
  mark(row: number, flag: number): void {
    this.flags[row] = (this.flags[row] as number) | flag
  }

  /** Adds a row with no key under `parent` (-1: the root); its index. */
  add(start: number, end: number, parent = -1): number {
    if (this.size === this.start.length) this.#grow()
    const i = this.size++
    this.start[i] = start
    this.end[i] = end
    this.keyStart[i] = -1
    this.first[i] = -1
    this.next[i] = -1
    this.flags[i] = 0
    this.parent[i] = parent
    this.keys[i] = undefined
    return i
  }

  #grow(): void {
    this.start = grown(this.start)
    this.end = grown(this.end)
    this.keyStart = grown(this.keyStart)
    this.keyEnd = grown(this.keyEnd)
    this.first = grown(this.first)
    this.next = grown(this.next)
    this.flags = grown(this.flags)
    this.parent = grown(this.parent)
  }

  /** The row reached from `row` by one path segment, or -1. */
  child(row: number, segment: string | number): number {
    const at = this.targets?.get(row) ?? row
    const index = this.#indexes?.get(at)
    if (index !== undefined) return lookup(index, segment)
    const sequence = ((this.flags[at] as number) & SEQUENCE) !== 0
    if (!sequence) return this.#member(at, String(segment))
    return isIndex(segment) ? this.#item(at, Number(segment)) : -1
  }

  /** The member `key` of the mapping row `at`, or -1 (an index is built when the mapping is wide). */
  #member(at: number, key: string): number {
    let count = 0
    for (let i = this.first[at] as number; i !== -1; i = this.next[i] as number) {
      if (this.keys[i] === key) return i
      if (++count === INDEX_AT) return lookup(this.#index(at, false), key)
    }
    return -1
  }

  /** The item `n` of the sequence row `at`, or -1 (an index is built when the sequence is long). */
  #item(at: number, n: number): number {
    let count = 0
    for (let i = this.first[at] as number; i !== -1; i = this.next[i] as number) {
      if (count === n) return i
      if (++count === INDEX_AT) return lookup(this.#index(at, true), n)
    }
    return -1
  }

  /** Builds the key (or item) index of a container. */
  #index(row: number, sequence: boolean): Map<string, number> | number[] {
    const index: Map<string, number> | number[] = sequence ? [] : new Map<string, number>()
    for (let i = this.first[row] as number; i !== -1; i = this.next[i] as number) {
      const key = this.keys[i]
      if (Array.isArray(index)) index.push(i)
      else if (key !== undefined && !index.has(key)) index.set(key, i)
    }
    ;(this.#indexes ??= new Map()).set(row, index)
    return index
  }
}

const isIndex = (segment: string | number): boolean =>
  typeof segment === "number" ? Number.isInteger(segment) : /^(?:0|[1-9][0-9]*)$/.test(segment)

const lookup = (index: Map<string, number> | number[], segment: string | number): number => {
  if (!Array.isArray(index)) return index.get(String(segment)) ?? -1
  return isIndex(segment) ? (index[Number(segment)] ?? -1) : -1
}
