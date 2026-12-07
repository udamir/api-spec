// Port of jsonc-parser 2.2.1 `visit` (MIT, Microsoft) with the `parseTree` visitor of `@stoplight/json` 3.21.7
// (Apache-2.0, Stoplight), as Spectral's `Json` parser runs them (`ignoreDuplicateKeys: false`,
// `preserveKeyOrder: true`, comments allowed, no trailing commas). Used only for text that `JSON.parse` rejects; the
// tree keeps their quirks (a property left without a value stays the current node, so later ranges can be lost).

import { itemAt } from "@api-spec/lint-core"
import type { Range, SeverityNumber } from "@api-spec/lint-core"
import type { RawDiagnostic } from "./diagnostics.ts"
import { SCAN_ERROR, TOKEN, JsoncScanner } from "./jsonc-scanner.ts"
import { JsoncTree } from "./jsonc-tree.ts"

/** jsonc-parser `ParseErrorCode`, with `printParseErrorCode` names. */
const ERROR = {
  INVALID_SYMBOL: 1,
  INVALID_NUMBER: 2,
  PROPERTY_EXPECTED: 3,
  VALUE_EXPECTED: 4,
  COLON_EXPECTED: 5,
  COMMA_EXPECTED: 6,
  CLOSE_BRACE_EXPECTED: 7,
  CLOSE_BRACKET_EXPECTED: 8,
  END_OF_FILE_EXPECTED: 9,
} as const

const ERROR_NAMES = [
  "",
  "InvalidSymbol",
  "InvalidNumberFormat",
  "PropertyNameExpected",
  "ValueExpected",
  "ColonExpected",
  "CommaExpected",
  "CloseBraceExpected",
  "CloseBracketExpected",
  "EndOfFileExpected",
  "InvalidCommentToken",
  "UnexpectedEndOfComment",
  "UnexpectedEndOfString",
  "UnexpectedEndOfNumber",
  "InvalidUnicode",
  "InvalidEscapeCharacter",
  "InvalidCharacter",
]

/** Scan errors as parse errors: `UnexpectedEndOfComment` 11 … `InvalidCharacter` 16. */
const SCAN_TO_PARSE: Readonly<Record<number, number>> = {
  [SCAN_ERROR.END_OF_COMMENT]: 11,
  [SCAN_ERROR.END_OF_STRING]: 12,
  [SCAN_ERROR.END_OF_NUMBER]: 13,
  [SCAN_ERROR.INVALID_UNICODE]: 14,
  [SCAN_ERROR.INVALID_ESCAPE]: 15,
  [SCAN_ERROR.INVALID_CHARACTER]: 16,
}

const LITERALS: Readonly<Record<number, unknown>> = { [TOKEN.NULL]: null, [TOKEN.TRUE]: true, [TOKEN.FALSE]: false }

const OBJECT_STOPS = [TOKEN.CLOSE_BRACE, TOKEN.COMMA]
const ARRAY_STOPS = [TOKEN.CLOSE_BRACKET, TOKEN.COMMA]

export interface JsoncResult {
  readonly tree: JsoncTree
  readonly diagnostics: RawDiagnostic[]
}

class JsoncParser {
  readonly #scanner: JsoncScanner
  readonly tree = new JsoncTree()
  readonly diagnostics: RawDiagnostic[] = []

  constructor(text: string) {
    this.#scanner = new JsoncScanner(text)
  }

  #range(): Range {
    const scanner = this.#scanner
    const line = scanner.tokenLine
    const character = scanner.tokenCharacter
    return { start: { line, character }, end: { line, character: character + scanner.tokenLength } }
  }

  #error(code: number): void {
    const severity: SeverityNumber = 0
    this.diagnostics.push({ code, message: itemAt(ERROR_NAMES, code), severity, range: this.#range() })
  }

  /** `scanNext`: the next token that is not trivia, reporting scan errors, comments are allowed. */
  #next(): number {
    for (;;) {
      const token = this.#scanner.scan()
      const scanError = SCAN_TO_PARSE[this.#scanner.scanError]
      if (scanError !== undefined) this.#error(scanError)
      if (token === TOKEN.UNKNOWN) this.#error(ERROR.INVALID_SYMBOL)
      else if (token < TOKEN.LINE_COMMENT || token > TOKEN.TRIVIA) return token
    }
  }

  /** `handleError` with its recovery: skip to a token of `until`, which stays current. */
  #recover(code: number, until: readonly number[]): void {
    this.#error(code)
    let token = this.#scanner.token
    while (token !== TOKEN.EOF && !until.includes(token)) token = this.#next()
  }

  parse(): void {
    this.#next()
    if (this.#scanner.token === TOKEN.EOF) return this.#error(ERROR.VALUE_EXPECTED)
    if (!this.#value()) return this.#error(ERROR.VALUE_EXPECTED)
    if (this.#scanner.token !== TOKEN.EOF) this.#error(ERROR.END_OF_FILE_EXPECTED)
  }

  #value(): boolean {
    const token = this.#scanner.token
    if (token === TOKEN.OPEN_BRACKET) return this.#array()
    if (token === TOKEN.OPEN_BRACE) return this.#object()
    if (token === TOKEN.STRING) {
      this.tree.literal(this.#scanner.value, this.#scanner)
      this.#next()
      return true
    }
    return this.#literal(token)
  }

  #literal(token: number): boolean {
    if (token === TOKEN.NUMBER) this.tree.literal(this.#number(), this.#scanner)
    else if (token in LITERALS) this.tree.literal(LITERALS[token], this.#scanner)
    else return false
    this.#next()
    return true
  }

  #number(): number {
    try {
      const value: unknown = JSON.parse(this.#scanner.value)
      if (typeof value === "number") return value
    } catch {
      // reported below, as jsonc-parser does
    }
    this.#error(ERROR.INVALID_NUMBER)
    return 0
  }

  #property(): boolean {
    if (this.#scanner.token !== TOKEN.STRING) {
      this.#recover(ERROR.PROPERTY_EXPECTED, OBJECT_STOPS)
      return false
    }
    this.tree.property(this.#scanner.value, this.#scanner, this.diagnostics)
    if (this.#next() !== TOKEN.COLON) {
      this.#recover(ERROR.COLON_EXPECTED, OBJECT_STOPS)
      return true
    }
    this.#next()
    if (!this.#value()) this.#recover(ERROR.VALUE_EXPECTED, OBJECT_STOPS)
    return true
  }

  #object(): boolean {
    this.tree.begin("object", this.#scanner)
    this.#next()
    this.#members(TOKEN.CLOSE_BRACE, () => {
      if (!this.#property()) this.#recover(ERROR.VALUE_EXPECTED, OBJECT_STOPS)
    })
    this.tree.end(this.#scanner)
    this.#close(TOKEN.CLOSE_BRACE, ERROR.CLOSE_BRACE_EXPECTED)
    return true
  }

  #array(): boolean {
    this.tree.begin("array", this.#scanner)
    this.#next()
    this.#members(TOKEN.CLOSE_BRACKET, () => {
      if (!this.#value()) this.#recover(ERROR.VALUE_EXPECTED, ARRAY_STOPS)
    })
    this.tree.end(this.#scanner)
    this.#close(TOKEN.CLOSE_BRACKET, ERROR.CLOSE_BRACKET_EXPECTED)
    return true
  }

  /** The member loop of `parseObject` / `parseArray`. */
  #members(close: number, member: () => void): void {
    let needsComma = false
    while (this.#scanner.token !== close && this.#scanner.token !== TOKEN.EOF) {
      if (this.#scanner.token === TOKEN.COMMA) {
        if (!needsComma) this.#error(ERROR.VALUE_EXPECTED)
        this.tree.comma()
        this.#next()
      } else if (needsComma) {
        this.#error(ERROR.COMMA_EXPECTED)
      }
      member()
      needsComma = true
    }
  }

  /** The closing bracket, or `CloseBraceExpected` / `CloseBracketExpected` at the end of the text (the member loop
   * only stops at the bracket or there, so jsonc-parser's skip to the bracket has nothing to skip). */
  #close(close: number, code: number): void {
    if (this.#scanner.token === close) this.#next()
    else this.#error(code)
  }
}

/** Parses JSON the way Spectral's `Json` parser does, tolerating every error. */
export const parseJsonc = (text: string): JsoncResult => {
  const parser = new JsoncParser(text)
  parser.parse()
  return { tree: parser.tree, diagnostics: parser.diagnostics }
}
