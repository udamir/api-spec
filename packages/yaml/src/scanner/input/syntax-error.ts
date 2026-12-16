// Folder `scanner/input/`: the input text: bytes to text, character classes, spans and the syntax error.
// Positions and the syntax error of the YAML 1.2 scanner. Offsets are UTF-16 code units (end exclusive); lines and
// columns are 1-based and computed on demand from a line index, so the scanner itself tracks only offsets.

/* oxlint-disable typescript/no-unsafe-type-assertion -- line starts are searched within their length */
/** A source range: offsets and the line and column of both ends. */
export interface Span {
  /** The offset of the first character (UTF-16 code units). */
  readonly start: number
  /** The offset after the last character (exclusive). */
  readonly end: number
  /** The 1-based line of `start`. */
  readonly line: number
  /** The 1-based column of `start`. */
  readonly column: number
  /** The 1-based line of `end`. */
  readonly endLine: number
  /** The 1-based column of `end`. */
  readonly endColumn: number
}

/**
 * The line starts of a text, built on first use: `\n`, `\r\n` and `\r` end a line (YAML 1.2 line breaks), so a
 * position's line and column agree with what an editor shows.
 */
export class LineIndex {
  readonly #text: string
  #starts: Int32Array | undefined

  constructor(text: string) {
    this.#text = text
  }

  /** The 1-based line and column of an offset, as `[line, column]`. */
  position(offset: number): [number, number] {
    const starts = (this.#starts ??= lineStarts(this.#text))
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >>> 1
      if ((starts[middle] as number) <= offset) low = middle
      else high = middle - 1
    }
    return [low + 1, offset - (starts[low] as number) + 1]
  }

  /** The span of `[start, end)`. */
  span(start: number, end: number): Span {
    const [line, column] = this.position(start)
    const [endLine, endColumn] = this.position(end)
    return { start, end, line, column, endLine, endColumn }
  }
}

const lineStarts = (text: string): Int32Array => {
  const starts: number[] = [0]
  const length = text.length
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x0d && text.charCodeAt(i + 1) === 0x0a) i++
    if (code === 0x0a || code === 0x0d) starts.push(i + 1)
  }
  return Int32Array.from(starts)
}

/** What reading YAML throws: a stable `code`, the `span` of the offending text, a message ending with its position. */
export class YamlSyntaxError extends SyntaxError {
  /** A stable code for the kind of error. */
  readonly code: string
  /** Where the offending text is. */
  readonly span: Span

  /** An error of the kind `code`; the message gets the line and column of `span` appended. */
  constructor(code: string, message: string, span: Span) {
    super(`${message} at line ${span.line}, column ${span.column}`)
    this.name = "YamlSyntaxError"
    this.code = code
    this.span = span
  }
}
