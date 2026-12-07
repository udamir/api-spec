// Ranges and line maps: offsets to 0-based line/character, built on first use in one linear pass (design P6).

import { itemAt } from "./array.ts"
import type { Position, Range } from "./types.ts"

export const EMPTY_RANGE: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }

export const range = (startLine: number, startChar: number, endLine: number, endChar: number): Range => ({
  start: { line: startLine, character: startChar },
  end: { line: endLine, character: endChar },
})

/** Which characters end a line: `"any"` is `\n`, `\r\n` and a lone `\r` (JSON, jsonc-parser), `"lf"` is `\n` only (`@stoplight/yaml`). */
export type LineEndings = "any" | "lf"

const LF = 10
const CR = 13

const lfLineStarts = (text: string): number[] => {
  const starts = [0]
  let at = text.indexOf("\n")
  while (at !== -1) {
    starts.push(at + 1)
    at = text.indexOf("\n", at + 1)
  }
  return starts
}

const anyLineStarts = (text: string): number[] => {
  const starts = [0]
  const length = text.length
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(i)
    if (code === CR && text.charCodeAt(i + 1) === LF) i++
    if (code === LF || code === CR) starts.push(i + 1)
  }
  return starts
}

/** Offsets of line starts in `text`, in one linear pass; by default `\n`, `\r\n` and a lone `\r` end a line. */
export const lineStarts = (text: string, endings: LineEndings = "any"): number[] =>
  endings === "lf" ? lfLineStarts(text) : anyLineStarts(text)

/** Converts offsets to positions; the line index is built lazily. */
export class LineMap {
  readonly #text: string
  readonly #endings: LineEndings
  #starts: number[] | undefined

  constructor(text: string, endings: LineEndings = "any") {
    this.#text = text
    this.#endings = endings
  }

  get lineCount(): number {
    return this.#lines().length
  }

  /** Offsets of the line starts. */
  get starts(): readonly number[] {
    return this.#lines()
  }

  #lines(): number[] {
    this.#starts ??= lineStarts(this.#text, this.#endings)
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
