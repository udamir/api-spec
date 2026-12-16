// The scanner's token kinds and its token queue: parallel typed arrays used as a queue, so a token is a few numbers
// and never an object. A token holds its kind, its span and up to four numbers (`a`…`d`, by kind) plus a string for
// scalars whose value differs from their source text (set by the scalar scanners: a SCALAR's `value` is undefined
// when its value is the span `a`..`b`).

/* oxlint-disable typescript/no-unsafe-type-assertion -- the queue arrays are read within `head`..`tail` */
export const STREAM_START = 1
export const STREAM_END = 2
/** `%YAML`: `a`/`b` the version's span. */
export const VERSION_DIRECTIVE = 3
/** `%TAG`: `a`/`b` the handle's span, `c`/`d` the prefix's span. */
export const TAG_DIRECTIVE = 4
/** Any other directive (ignored). */
export const RESERVED_DIRECTIVE = 5
export const DOCUMENT_START = 6
export const DOCUMENT_END = 7
export const BLOCK_SEQUENCE_START = 8
export const BLOCK_MAPPING_START = 9
export const BLOCK_END = 10
export const FLOW_SEQUENCE_START = 11
export const FLOW_SEQUENCE_END = 12
export const FLOW_MAPPING_START = 13
export const FLOW_MAPPING_END = 14
export const BLOCK_ENTRY = 15
export const FLOW_ENTRY = 16
export const KEY = 17
export const VALUE = 18
/** `*name`: `a`/`b` the name's span. */
export const ALIAS = 19
/** `&name`: `a`/`b` the name's span. */
export const ANCHOR = 20
/** `!…`: `a`/`b` the handle's span (`a === -1`: verbatim), `c`/`d` the suffix's span. */
export const TAG = 21
/** `a`/`b` the value's span when `value` is undefined; `style` the scalar style. */
export const SCALAR = 22

/** Scalar styles (also the event's `style`). */
export const PLAIN = 1
export const SINGLE_QUOTED = 2
export const DOUBLE_QUOTED = 3
export const LITERAL = 4
export const FOLDED = 5

const INITIAL = 64

export class TokenQueue {
  kind = new Uint8Array(INITIAL)
  start = new Int32Array(INITIAL)
  end = new Int32Array(INITIAL)
  a = new Int32Array(INITIAL)
  b = new Int32Array(INITIAL)
  c = new Int32Array(INITIAL)
  d = new Int32Array(INITIAL)
  style = new Uint8Array(INITIAL)
  value: (string | undefined)[] = Array.from<string | undefined>({ length: INITIAL })
  head = 0
  tail = 0

  /** Appends a token; its index. */
  push(kind: number, start: number, end: number): number {
    if (this.tail === this.kind.length) this.#grow()
    const i = this.tail++
    this.kind[i] = kind
    this.start[i] = start
    this.end[i] = end
    return i
  }

  /** Inserts a token (no extra fields) `offset` tokens after the head. */
  insert(offset: number, kind: number, start: number, end: number): void {
    if (this.tail === this.kind.length) this.#grow()
    const at = this.head + offset
    for (let j = this.tail++; j > at; j--) this.#copy(j - 1, j)
    this.kind[at] = kind
    this.start[at] = start
    this.end[at] = end
  }

  /** Copies token `from` to slot `to` (an insertion shifts the few tokens after a pending key one by one). */
  #copy(from: number, to: number): void {
    this.kind[to] = this.kind[from] as number
    this.start[to] = this.start[from] as number
    this.end[to] = this.end[from] as number
    this.a[to] = this.a[from] as number
    this.b[to] = this.b[from] as number
    this.c[to] = this.c[from] as number
    this.d[to] = this.d[from] as number
    this.style[to] = this.style[from] as number
    this.value[to] = this.value[from]
  }

  /** Drops the head token. */
  shift(): void {
    if (++this.head === this.tail) this.head = this.tail = 0
  }

  #grow(): void {
    const used = this.tail - this.head
    const size = used * 2 > this.kind.length ? this.kind.length * 2 : this.kind.length
    this.kind = move(this.kind, new Uint8Array(size), this.head, this.tail)
    this.start = move(this.start, new Int32Array(size), this.head, this.tail)
    this.end = move(this.end, new Int32Array(size), this.head, this.tail)
    this.a = move(this.a, new Int32Array(size), this.head, this.tail)
    this.b = move(this.b, new Int32Array(size), this.head, this.tail)
    this.c = move(this.c, new Int32Array(size), this.head, this.tail)
    this.d = move(this.d, new Int32Array(size), this.head, this.tail)
    this.style = move(this.style, new Uint8Array(size), this.head, this.tail)
    const value = Array.from<string | undefined>({ length: size })
    for (let i = this.head; i < this.tail; i++) value[i - this.head] = this.value[i]
    this.value = value
    this.head = 0
    this.tail = used
  }
}

const move = <T extends Uint8Array | Int32Array>(from: T, to: T, head: number, tail: number): T => {
  to.set(from.subarray(head, tail))
  return to
}
