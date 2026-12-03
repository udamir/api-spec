// Ranges and line maps: offsets to 0-based line/character, built on first use with one `indexOf` pass (design P6).

import { itemAt } from "./array.ts"
import type { Position, Range } from "./types.ts"

export const EMPTY_RANGE: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }

export const range = (startLine: number, startChar: number, endLine: number, endChar: number): Range => ({
  start: { line: startLine, character: startChar },
  end: { line: endLine, character: endChar },
})

/** Offsets of line starts in `text`; `\n`, `\r\n` and lone `\r` end a line. */
export const lineStarts = (text: string): number[] => {
  const starts = [0]
  let from = 0
  for (;;) {
    const lf = text.indexOf("\n", from)
    const cr = text.indexOf("\r", from)
    if (lf === -1 && cr === -1) return starts
    const next = cr !== -1 && (lf === -1 || cr < lf) ? (text.charCodeAt(cr + 1) === 10 ? cr + 2 : cr + 1) : lf + 1
    starts.push(next)
    from = next
  }
}

/** Converts offsets to positions; the line index is built lazily. */
export class LineMap {
  readonly #text: string
  #starts: number[] | undefined

  constructor(text: string) {
    this.#text = text
  }

  get lineCount(): number {
    return this.#lines().length
  }

  #lines(): number[] {
    this.#starts ??= lineStarts(this.#text)
    return this.#starts
  }

  position(offset: number): Position {
    const starts = this.#lines()
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (itemAt(starts, mid) <= offset) low = mid
      else high = mid - 1
    }
    return { line: low, character: offset - itemAt(starts, low) }
  }

  range(start: number, end: number): Range {
    return { start: this.position(start), end: this.position(end) }
  }
}
