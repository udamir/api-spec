// Port of the scanner of jsonc-parser 2.2.1 (MIT, Microsoft), which `@stoplight/json` uses for Spectral's `Json`
// parser. Only the tolerant path needs it: text that `JSON.parse` rejects. Token positions and errors are its own.

/** Token kinds (jsonc-parser `SyntaxKind`). */
export const TOKEN = {
  OPEN_BRACE: 1,
  CLOSE_BRACE: 2,
  OPEN_BRACKET: 3,
  CLOSE_BRACKET: 4,
  COMMA: 5,
  COLON: 6,
  NULL: 7,
  TRUE: 8,
  FALSE: 9,
  STRING: 10,
  NUMBER: 11,
  LINE_COMMENT: 12,
  BLOCK_COMMENT: 13,
  LINE_BREAK: 14,
  TRIVIA: 15,
  UNKNOWN: 16,
  EOF: 17,
} as const

/** Scan errors (jsonc-parser `ScanError`). */
export const SCAN_ERROR = {
  NONE: 0,
  END_OF_COMMENT: 1,
  END_OF_STRING: 2,
  END_OF_NUMBER: 3,
  INVALID_UNICODE: 4,
  INVALID_ESCAPE: 5,
  INVALID_CHARACTER: 6,
} as const

const PUNCTUATION: Readonly<Record<number, number>> = {
  123: TOKEN.OPEN_BRACE,
  125: TOKEN.CLOSE_BRACE,
  91: TOKEN.OPEN_BRACKET,
  93: TOKEN.CLOSE_BRACKET,
  58: TOKEN.COLON,
  44: TOKEN.COMMA,
}

const KEYWORDS: Readonly<Record<string, number>> = { true: TOKEN.TRUE, false: TOKEN.FALSE, null: TOKEN.NULL }

const ESCAPES: Readonly<Record<number, string>> = {
  34: '"',
  92: "\\",
  47: "/",
  98: "\b",
  102: "\f",
  110: "\n",
  114: "\r",
  116: "\t",
}

export const isLineBreak = (code: number): boolean => code === 10 || code === 13 || code === 8232 || code === 8233

const WHITE_SPACE = new Set([32, 9, 11, 12, 160, 5760, 8239, 8287, 12288, 65279])

const isWhiteSpace = (code: number): boolean => WHITE_SPACE.has(code) || (code >= 8192 && code <= 8203)

const isDigit = (code: number): boolean => code >= 48 && code <= 57

/** Characters that end a word (`true`, an unknown symbol): whitespace, line breaks and `{}[]":,/`. */
const ENDS_WORD = new Set([125, 93, 123, 91, 34, 58, 44, 47])
const isWordCharacter = (code: number): boolean => !isWhiteSpace(code) && !isLineBreak(code) && !ENDS_WORD.has(code)

const hexDigit = (code: number): number => {
  if (code >= 48 && code <= 57) return code - 48
  if (code >= 65 && code <= 70) return code - 55
  return code >= 97 && code <= 102 ? code - 87 : -1
}

export class JsoncScanner {
  readonly #text: string
  pos = 0
  value = ""
  tokenOffset = 0
  token: number = TOKEN.UNKNOWN
  scanError: number = SCAN_ERROR.NONE
  #lineNumber = 0
  #tokenLine = 0
  #lineStart = 0
  #tokenLineStart = 0

  constructor(text: string) {
    this.#text = text
  }

  get tokenLength(): number {
    return this.pos - this.tokenOffset
  }

  get tokenLine(): number {
    return this.#tokenLine
  }

  get tokenCharacter(): number {
    return this.tokenOffset - this.#tokenLineStart
  }

  scan(): number {
    this.value = ""
    this.scanError = SCAN_ERROR.NONE
    this.tokenOffset = this.pos
    this.#tokenLine = this.#lineNumber
    this.#tokenLineStart = this.#lineStart
    if (this.pos >= this.#text.length) {
      this.tokenOffset = this.#text.length
      this.token = TOKEN.EOF
      return this.token
    }
    this.token = this.#next(this.#text.charCodeAt(this.pos))
    return this.token
  }

  #next(code: number): number {
    if (isWhiteSpace(code)) return this.#whiteSpace()
    if (isLineBreak(code)) return this.#lineBreak(code)
    const punctuation = PUNCTUATION[code]
    if (punctuation !== undefined) {
      this.pos++
      return punctuation
    }
    if (code === 34) {
      this.pos++
      this.value = this.#string()
      return TOKEN.STRING
    }
    if (code === 47) return this.#slash()
    if (code === 45 || isDigit(code)) return this.#number(code)
    return this.#word()
  }

  #whiteSpace(): number {
    const start = this.pos
    while (isWhiteSpace(this.#text.charCodeAt(this.pos))) this.pos++
    this.value = this.#text.slice(start, this.pos)
    return TOKEN.TRIVIA
  }

  #lineBreak(code: number): number {
    this.pos++
    this.value = String.fromCharCode(code)
    if (code === 13 && this.#text.charCodeAt(this.pos) === 10) {
      this.pos++
      this.value += "\n"
    }
    this.#newLine()
    return TOKEN.LINE_BREAK
  }

  #newLine(): void {
    this.#lineNumber++
    this.#lineStart = this.pos
  }

  #number(code: number): number {
    if (code === 45) {
      this.pos++
      this.value = "-"
      if (this.pos === this.#text.length || !isDigit(this.#text.charCodeAt(this.pos))) return TOKEN.UNKNOWN
    }
    this.value += this.#numberText()
    return TOKEN.NUMBER
  }

  #digits(): void {
    while (this.pos < this.#text.length && isDigit(this.#text.charCodeAt(this.pos))) this.pos++
  }

  /** jsonc-parser `scanNumber`. */
  #numberText(): string {
    const text = this.#text
    const start = this.pos
    if (text.charCodeAt(this.pos) === 48) this.pos++
    else {
      this.pos++
      this.#digits()
    }
    if (this.pos < text.length && text.charCodeAt(this.pos) === 46) {
      this.pos++
      if (!(this.pos < text.length && isDigit(text.charCodeAt(this.pos)))) {
        this.scanError = SCAN_ERROR.END_OF_NUMBER
        return text.slice(start, this.pos)
      }
      this.#digits()
    }
    return text.slice(start, this.#exponent())
  }

  /** The exponent of a number; returns where the number text ends. */
  #exponent(): number {
    const text = this.#text
    const end = this.pos
    const code = text.charCodeAt(this.pos)
    if (!(this.pos < text.length && (code === 69 || code === 101))) return end
    this.pos++
    const sign = text.charCodeAt(this.pos)
    if ((this.pos < text.length && sign === 43) || sign === 45) this.pos++
    if (this.pos < text.length && isDigit(text.charCodeAt(this.pos))) {
      this.#digits()
      return this.pos
    }
    this.scanError = SCAN_ERROR.END_OF_NUMBER
    return end
  }

  #slash(): number {
    const text = this.#text
    const start = this.pos
    const next = text.charCodeAt(this.pos + 1)
    if (next === 47) {
      this.pos += 2
      while (this.pos < text.length && !isLineBreak(text.charCodeAt(this.pos))) this.pos++
      this.value = text.slice(start, this.pos)
      return TOKEN.LINE_COMMENT
    }
    if (next === 42) return this.#blockComment(start)
    this.value = "/"
    this.pos++
    return TOKEN.UNKNOWN
  }

  #blockComment(start: number): number {
    const text = this.#text
    this.pos += 2
    const safeLength = text.length - 1
    let closed = false
    while (this.pos < safeLength) {
      const code = text.charCodeAt(this.pos)
      if (code === 42 && text.charCodeAt(this.pos + 1) === 47) {
        this.pos += 2
        closed = true
        break
      }
      this.pos++
      if (isLineBreak(code)) {
        if (code === 13 && text.charCodeAt(this.pos) === 10) this.pos++
        this.#newLine()
      }
    }
    if (!closed) {
      this.pos++
      this.scanError = SCAN_ERROR.END_OF_COMMENT
    }
    this.value = text.slice(start, this.pos)
    return TOKEN.BLOCK_COMMENT
  }

  /** A keyword or an unknown symbol; the first character is always part of the word (the others are tokens). */
  #word(): number {
    const text = this.#text
    this.pos++
    while (this.pos < text.length && isWordCharacter(text.charCodeAt(this.pos))) this.pos++
    this.value = text.slice(this.tokenOffset, this.pos)
    return KEYWORDS[this.value] ?? TOKEN.UNKNOWN
  }

  /** jsonc-parser `scanString`, after the opening quote. */
  #string(): string {
    const text = this.#text
    let result = ""
    let start = this.pos
    for (;;) {
      if (this.pos >= text.length) {
        this.scanError = SCAN_ERROR.END_OF_STRING
        return result + text.slice(start, this.pos)
      }
      const code = text.charCodeAt(this.pos)
      if (code === 34) {
        result += text.slice(start, this.pos)
        this.pos++
        return result
      }
      if (code === 92) {
        result += text.slice(start, this.pos)
        const escaped = this.#escape()
        if (escaped === undefined) return result
        result += escaped
        start = this.pos
        continue
      }
      if (code <= 0x1f && isLineBreak(code)) {
        this.scanError = SCAN_ERROR.END_OF_STRING
        return result + text.slice(start, this.pos)
      }
      if (code <= 0x1f) this.scanError = SCAN_ERROR.INVALID_CHARACTER
      this.pos++
    }
  }

  /** The text of an escape sequence at the backslash; `undefined` at the end of the text. */
  #escape(): string | undefined {
    const text = this.#text
    this.pos++
    if (this.pos >= text.length) {
      this.scanError = SCAN_ERROR.END_OF_STRING
      return undefined
    }
    const code = text.charCodeAt(this.pos++)
    const simple = ESCAPES[code]
    if (simple !== undefined) return simple
    if (code !== 117) {
      this.scanError = SCAN_ERROR.INVALID_ESCAPE
      return ""
    }
    const unicode = this.#hex4()
    if (unicode >= 0) return String.fromCharCode(unicode)
    this.scanError = SCAN_ERROR.INVALID_UNICODE
    return ""
  }

  /** jsonc-parser `scanHexDigits(4, true)`. */
  #hex4(): number {
    let value = 0
    let digits = 0
    while (digits < 4) {
      const digit = hexDigit(this.#text.charCodeAt(this.pos))
      if (digit === -1) break
      value = value * 16 + digit
      this.pos++
      digits++
    }
    return digits < 4 ? -1 : value
  }
}
