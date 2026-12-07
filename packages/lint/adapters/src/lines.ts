// Line indexes of Spectral's two parsers, built on first use by `@api-spec/lint-core`'s `LineMap`: `@stoplight/yaml` ends a
// line at `\n` only, jsonc-parser (`@stoplight/json`) also at `\r\n` and a lone `\r`, which is all valid JSON can hold
// outside strings.

import { itemAt, LineMap } from "@api-spec/lint-core"

/** Offsets to 0-based positions (UTF-16 code units), plus `@stoplight/yaml`'s `lineMap` entries. */
export class LineIndex extends LineMap {
  readonly #length: number

  /** With `crlf`, `\r\n` and a lone `\r` end a line too. */
  constructor(text: string, crlf = false) {
    super(text, crlf ? "any" : "lf")
    this.#length = text.length
  }

  /** Entry `line` of `@stoplight/yaml`'s `lineMap`: the start of the next line, or the text length + 1 after the last. */
  lineMapEntry(line: number): number {
    const starts = this.starts
    if (line + 1 < starts.length) return itemAt(starts, line + 1)
    return line + 1 === starts.length ? this.#length + 1 : Number.NaN
  }
}
