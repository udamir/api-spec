// The scanner's state: the position, the block indentation stack, the flow level, the possible simple keys (one
// per flow level) and the token queue. Every stack is a growable typed array, so nesting depth costs memory linear in
// the depth and never the call stack.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the stacks are read below their tops */
import { charLength, invalidCharacter } from "../input/characters.ts"
import { LineIndex, YamlSyntaxError } from "../input/syntax-error.ts"
import { TokenQueue } from "./queue.ts"

/** An implicit ("simple") key may span at most this many characters (YAML 1.2, 7.4). */
export const MAX_KEY = 1024

const grownInt = (array: Int32Array<ArrayBuffer>, size: number): Int32Array<ArrayBuffer> => {
  if (size < array.length) return array
  const next = new Int32Array(array.length * 2)
  next.set(array)
  return next
}

export class ScanState {
  readonly text: string
  readonly length: number
  pos = 0
  /** Offset of the current line's first character. */
  lineStart = 0
  /** The line start of the last token fetched (a token on a new line starts its line). */
  tokenLine = -1
  flowLevel = 0
  /** The current block indentation column (-1: none). */
  indent = -1
  indents = new Int32Array(16)
  indentTop = 0
  allowSimpleKey = true
  /** Whether a block collection may start on this line here (at a line start, after `-`, `?` or an explicit `:`). */
  compact = true
  /** Counts the fetches of content tokens; `jsonNode` is the count right after a JSON-like node (quoted or flow
   * collection), when a `:` is a value indicator even without a space after it (in flow context). */
  tokensFetched = 0
  jsonNode = -1
  /** Whether a `?` came since the last `:`: only an explicit key's value may be a compact collection. */
  explicitKey = false
  /** Whether no token but `...` came since the stream's start or the last `...`: a byte order mark may start a line. */
  prefix = true
  /** The line that `...` ended: nothing but a comment may follow on it. */
  documentEndLine = -1
  /** The possible simple key per flow level: its token number (-1: none), offset, line start, required, compact. */
  keyToken = new Int32Array(16).fill(-1)
  keyPos = new Int32Array(16)
  keyLine = new Int32Array(16)
  keyRequired = new Uint8Array(16)
  keyCompact = new Uint8Array(16)
  /** The lowest flow level that may hold a live possible simple key (keys are ordered by level, see `staleKeys`). */
  keyFloor = 0
  tokensTaken = 0
  /** Scratch results of the scalar scanners: line breaks folded, the value built, a block header's indicators. */
  folds = 0
  built = ""
  chomp = 0
  increment = 0
  contentEnd = 0
  done = false
  /** The offset of a `:` whose key is already queued (`earlyKey`), else -1. */
  pendingValue = -1
  /** Whether the head token is final (set by `peek`, cleared by `take`). */
  ready = false
  readonly queue = new TokenQueue()
  /** The offsets of flow collection ends read on a line not indented past their block (see `checkLine`). */
  looseFlowEnds: number[] | undefined = undefined
  /** Comment spans (`start`, `end` pairs), when collected. */
  readonly comments: number[] | undefined

  constructor(text: string, comments: boolean) {
    this.text = text
    this.length = text.length
    this.comments = comments ? [] : undefined
  }

  /** Throws a `YamlSyntaxError` for `[start, end)` (kept inside the text). */
  fail(code: string, message: string, start: number, end = start): never {
    const last = this.length
    throw new YamlSyntaxError(code, message, new LineIndex(this.text).span(Math.min(start, last), Math.min(end, last)))
  }

  /**
   * The length of the character at `pos` (`code`: a C0 control, or DEL and above) where an nb-char must be (plain
   * and block scalars, comments, anchors, directives); fails when it is not one.
   */
  char(pos: number, code: number): number {
    const length = charLength(this.text, pos, code)
    return length !== 0 ? length : this.fail("invalid-character", invalidCharacter(code), pos, pos + 1)
  }

  /** The end of the line from `pos` (its line break, or the end of the text); its characters must be nb-chars. */
  lineEnd(pos: number): number {
    const text = this.text
    for (;;) {
      let code = text.charCodeAt(pos)
      while (code >= 0x20 && code < 0x7f) code = text.charCodeAt(++pos)
      if (code === 0x0a || code === 0x0d || code !== code) return pos
      pos += code === 0x09 ? 1 : this.char(pos, code)
    }
  }

  /** Checks `[from, to)` holds only nb-chars. */
  chars(from: number, to: number): void {
    const text = this.text
    for (let pos = from; pos < to;) {
      const code = text.charCodeAt(pos)
      pos += (code >= 0x20 && code < 0x7f) || code === 0x09 ? 1 : this.char(pos, code)
    }
  }

  /** Grows the per-level key arrays for `flowLevel`. */
  growKeys(): void {
    const level = this.flowLevel
    if (level < this.keyToken.length) return
    const size = this.keyToken.length * 2
    const token = new Int32Array(size).fill(-1)
    token.set(this.keyToken)
    this.keyToken = token
    this.keyPos = grownInt(this.keyPos, size - 1)
    this.keyLine = grownInt(this.keyLine, size - 1)
    const required = new Uint8Array(size)
    required.set(this.keyRequired)
    this.keyRequired = required
    const compact = new Uint8Array(size)
    compact.set(this.keyCompact)
    this.keyCompact = compact
  }

  pushIndent(column: number): void {
    this.indents = grownInt(this.indents, this.indentTop)
    this.indents[this.indentTop++] = this.indent
    this.indent = column
  }

  popIndent(): void {
    this.indent = this.indents[--this.indentTop] as number
  }
}
