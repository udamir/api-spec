// The parser state of yaml-ast-parser's loader (`State`) and its error reporting: `throwError` (records an error once
// per message and position, then skips to the end of the line), `throwErrorFromPosition`, the tab warning and the
// line record behind `positionToLine`. Warnings yaml-ast-parser drops (`throwWarning` without `onWarning`) are not
// computed at all.

import { itemAt, newScalar } from "./node.ts"

/** A syntax error or warning, as yaml-ast-parser's `YAMLException` and its `Mark` describe it. */
export interface YamlError {
  /** yaml-ast-parser's message (`bad indentation of a mapping entry`). */
  readonly reason: string
  /** A warning (tabs in separation space) rather than an error. */
  readonly isWarning: boolean
  /** 0-based line as the parser counted lines (a `\r` ends one too). */
  readonly line: number
  /** 0-based column on that line. */
  readonly column: number
  /** Offset in the text the parser read. */
  readonly position: number
  /** The error covers the rest of its line (unknown tags). */
  readonly toLineEnd: boolean
}

/** Node kinds as the loader names them in `state.kind`. */
export type StateKind = "scalar" | "sequence" | "mapping" | null

/** An object used as a map the way yaml-ast-parser uses one (inherited members included). */
export type Table = Record<string, unknown>

export class State {
  readonly input: string
  /** The length of the text before the trailing `\0`. */
  readonly length: number
  position = 0
  line = 0
  lineStart = 0
  lineIndent = 0
  /** The tag being read: `undefined` after a verbatim tag that ran to the end of the text, as in yaml-ast-parser. */
  tag: string | null | undefined = null
  anchor: string | null = null
  kind: StateKind = null
  result: unknown = null
  version: string | null = null
  anchorMap: Table = {}
  tagMap: Table = {}
  readonly errors: YamlError[] = []
  readonly documents: unknown[] = []
  /** The parameters of the next nested `composeNode` call. */
  callIndent = 0
  callContext = 0
  callSeek = false
  callCompact = false
  /** The scalar a scalar reader is reading (yaml-ast-parser's `state.result` while it reads one). */
  scalar = newScalar()
  /** What the last `composeNode` returned. */
  returned = false
  /**
   * The separation space a plain scalar looked past before it gave the line back: from `aheadFrom` on line
   * `aheadLine`, it ends at `aheadTo` (line, line start and indentation as recorded) after `aheadBreaks` line breaks.
   * The next separation space read from there takes it instead of reading the lines again.
   */
  aheadFrom = -1
  aheadLine = 0
  aheadTo = 0
  aheadToLine = 0
  aheadToLineStart = 0
  aheadToIndent = 0
  aheadBreaks = 0
  /** Keys of the errors `throwError` recorded: one per message and position. */
  readonly #recorded = new Set<string>()
  /** Every line `readLineBreak` read, in reading order (lines read again after a rewind are recorded again). */
  readonly #lineStarts: number[] = []
  readonly #lineNumbers: number[] = []
  /** Running maximum of `#lineStarts`, built on the first lookup after the record stopped being sorted. */
  readonly #maxima: number[] = []
  #sorted = true

  constructor(input: string) {
    this.length = input.length
    this.input = `${input}\0`
  }

  /** `readLineBreak`'s record of a new line. */
  recordLine(start: number, line: number): void {
    const starts = this.#lineStarts
    if (this.#sorted && starts.length > 0 && itemAt(starts, starts.length - 1) > start) this.#sorted = false
    starts.push(start)
    this.#lineNumbers.push(line)
  }

  /**
   * `positionToLine`: the last record before the first one that starts after `position` (a binary search over the
   * record, or over its running maximum when a rewind made it unsorted: both find that first record).
   */
  lineAt(position: number): { readonly line: number; readonly start: number } {
    const keys = this.#sorted ? this.#lineStarts : this.#runningMaxima()
    let low = 0
    let high = keys.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (itemAt(keys, middle) > position) high = middle
      else low = middle + 1
    }
    if (low === 0) return { line: 0, start: 0 }
    return { line: itemAt(this.#lineNumbers, low - 1), start: itemAt(this.#lineStarts, low - 1) }
  }

  #runningMaxima(): number[] {
    const starts = this.#lineStarts
    const maxima = this.#maxima
    for (let i = maxima.length; i < starts.length; i++) {
      maxima.push(i === 0 ? itemAt(starts, 0) : Math.max(itemAt(maxima, i - 1), itemAt(starts, i)))
    }
    return maxima
  }

  /** Records an error once per message and position (`throwError`'s `errorMap`); false when it was a repeat. */
  recordOnce(reason: string): boolean {
    const column = this.position - this.lineStart
    const key = `${reason}\0${this.position}\0${this.line}\0${column}`
    if (this.#recorded.has(key)) return false
    this.#recorded.add(key)
    this.errors.push({ reason, isWarning: false, line: this.line, column, position: this.position, toLineEnd: false })
    return true
  }

  /** The tab warning of `skipSeparationSpace` (recorded every time). */
  warnTab(): void {
    const column = this.position - this.lineStart
    this.errors.push({
      reason: TAB_WARNING,
      isWarning: true,
      line: this.line,
      column,
      position: this.position,
      toLineEnd: false,
    })
  }
}

const TAB_WARNING = "Using tabs can lead to unpredictable results"

/**
 * `throwError`: the error, once per message and position; then the position moves to the end of the line (to the
 * character before the line break, or onto it when the error was right before it).
 */
export const throwError = (state: State, reason: string): void => {
  if (!state.recordOnce(reason)) return
  const input = state.input
  const origin = state.position
  for (;;) {
    if (state.position >= input.length - 1) return
    const code = input.charCodeAt(state.position)
    if (code === 0x0a || code === 0x0d) {
      state.position--
      if (state.position === origin) state.position += 1
      return
    }
    state.position++
  }
}

/** `throwErrorFromPosition` (its duplicate check never matches: it compares a bare message with `throwError`'s keys). */
export const throwErrorAt = (state: State, position: number, reason: string): void => {
  const { line, start } = state.lineAt(position)
  state.errors.push({ reason, isWarning: false, line, column: position - start, position, toLineEnd: true })
}

/** The anchor table's own-member test as the loader calls it (`state.anchorMap.hasOwnProperty(alias)`). */
export const hasAnchor = (state: State, name: string): boolean => {
  const own = state.anchorMap["hasOwnProperty"]
  if (typeof own !== "function") throw new TypeError("state.anchorMap.hasOwnProperty is not a function")
  return Boolean(Reflect.apply(own, state.anchorMap, [name]))
}
