// The event parser's state: the current event (its fields, so producing an event allocates nothing), the stack of
// parser states to return to (a growable byte array: nesting costs no call stack) and the document's directives.

/* oxlint-disable typescript/no-unsafe-type-assertion -- queue fields are read at the head index `peek` returns */
import { peek, take } from "../tokens/stream.ts"
import type { ScanState } from "../tokens/state.ts"
import { PLAIN } from "../tokens/queue.ts"

export const STREAM_START_EVENT = 1
export const STREAM_END_EVENT = 2
export const DOCUMENT_START_EVENT = 3
export const DOCUMENT_END_EVENT = 4
export const SEQUENCE_START_EVENT = 5
export const SEQUENCE_END_EVENT = 6
export const MAPPING_START_EVENT = 7
export const MAPPING_END_EVENT = 8
export const SCALAR_EVENT = 9
export const ALIAS_EVENT = 10

/** A collection's `style`. */
export const BLOCK_STYLE = 0
export const FLOW_STYLE = 1

// Parser states (what to parse next). Grouped by module: documents, block collections, flow collections.
export const DOCUMENT_START = 0
export const DOCUMENT_CONTENT = 1
export const DOCUMENT_END = 2
export const STREAM_DONE = 3
export const STREAM_START = 4
export const BLOCK_SEQUENCE_FIRST_ENTRY = 10
export const BLOCK_SEQUENCE_ENTRY = 11
export const INDENTLESS_SEQUENCE_ENTRY = 12
export const BLOCK_MAPPING_FIRST_KEY = 13
export const BLOCK_MAPPING_KEY = 14
export const BLOCK_MAPPING_VALUE = 15
/** A block mapping's value after a `:` the fast path took (`fastKey`); `valueIndicatorEnd` is where the `:` ends. */
export const BLOCK_MAPPING_TAKEN_VALUE = 16
export const FLOW_SEQUENCE_FIRST_ENTRY = 20
export const FLOW_SEQUENCE_ENTRY = 21
export const FLOW_SEQUENCE_PAIR_KEY = 22
export const FLOW_SEQUENCE_PAIR_VALUE = 23
export const FLOW_SEQUENCE_PAIR_END = 24
export const FLOW_MAPPING_FIRST_KEY = 25
export const FLOW_MAPPING_KEY = 26
export const FLOW_MAPPING_VALUE = 27
export const FLOW_MAPPING_EMPTY_VALUE = 28

export class EventState {
  readonly s: ScanState
  readonly text: string
  state = STREAM_START
  states = new Uint8Array(64)
  top = 0
  /** The event: kind and span. */
  kind = 0
  start = 0
  end = 0
  /** Properties of a node event: the anchor's name span (-1: none), the resolved tag and its span. */
  anchorStart = -1
  anchorEnd = -1
  tag: string | undefined = undefined
  tagStart = -1
  tagEnd = -1
  /** The scalar style (`PLAIN` …) or the collection style (`BLOCK_STYLE`, `FLOW_STYLE`). */
  style = 0
  /** A scalar's value (`valueText`, or else the span), an alias's name span. */
  valueStart = 0
  valueEnd = 0
  valueText: string | undefined = undefined
  /** The end of the `:` that `fastKey` took (state `BLOCK_MAPPING_TAKEN_VALUE`). */
  valueIndicatorEnd = 0
  /** A key `fastMapping` found for `fastKey`: its offset and its `:`'s. */
  knownKey = -1
  knownColon = -1
  /** Whether a document start or end is explicit (`---`, `...`). */
  explicit = false
  /** The document's `%YAML` version, if any. */
  version: string | undefined = undefined
  /** The document's `%TAG` handles, if any. */
  handles: Map<string, string> | undefined = undefined
  /** Whether the previous document ended with `...` (or none came before): a bare document may follow. */
  ended = true
  /** Warnings (a newer `%YAML` version, a reserved directive): code, message, offsets. */
  warnings: { readonly code: string; readonly message: string; readonly start: number; readonly end: number }[] = []

  constructor(s: ScanState) {
    this.s = s
    this.text = s.text
  }

  /** A scalar's value. */
  value(): string {
    return this.valueText ?? this.text.slice(this.valueStart, this.valueEnd)
  }

  /** The anchor's (or an alias's) name. */
  anchor(): string | undefined {
    if (this.kind === ALIAS_EVENT) return this.text.slice(this.valueStart, this.valueEnd)
    return this.anchorStart === -1 ? undefined : this.text.slice(this.anchorStart, this.anchorEnd)
  }

  push(state: number): void {
    if (this.top === this.states.length) {
      const states = new Uint8Array(this.top * 2)
      states.set(this.states)
      this.states = states
    }
    this.states[this.top++] = state
  }

  pop(): void {
    this.state = this.states[--this.top] as number
  }

  /** Clears the node properties. */
  clear(): void {
    this.anchorStart = this.anchorEnd = this.tagStart = this.tagEnd = -1
    this.tag = undefined
  }

  /** Sets an event without properties. */
  set(kind: number, start: number, end: number): void {
    this.clear()
    this.kind = kind
    this.start = start
    this.end = end
  }

  /** An empty plain scalar at `pos` without properties. */
  empty(pos: number): void {
    this.clear()
    this.scalar(pos)
  }

  /** An empty plain scalar at `pos` (properties kept). */
  scalar(pos: number): void {
    this.kind = SCALAR_EVENT
    this.start = this.end = this.valueStart = this.valueEnd = pos
    this.valueText = undefined
    this.style = PLAIN
  }

  /** The kind of the head token. */
  token(): number {
    return this.s.queue.kind[peek(this.s)] as number
  }

  /** The head token's start offset. */
  tokenStart(): number {
    return this.s.queue.start[peek(this.s)] as number
  }

  /** Takes the head token; its end offset. */
  takeEnd(): number {
    const end = this.s.queue.end[peek(this.s)] as number
    take(this.s)
    return end
  }

  /** Records a warning on `[start, end)`. */
  warn(code: string, message: string, start: number, end: number): void {
    this.warnings.push({ code, message, start, end })
  }

  /** Fails at the head token. */
  unexpected(code: string, message: string): never {
    const i = peek(this.s)
    return this.s.fail(code, message, this.s.queue.start[i] as number, this.s.queue.end[i])
  }
}
