// Simple conditions of Criterion Objects (Arazzo Specification, "Criterion Object": "Literals" and "Operators"): a
// condition combines runtime expressions, literals (`true`, `false`, `null`, numbers, strings in single quotes with
// `''` for a quote) and the operators `<`, `<=`, `>`, `>=`, `==`, `!=`, `!`, `&&`, `||`, `()` (grouping), `[]` (index)
// and `.` (property de-reference). `simpleConditionProblem` gives why a condition is not one, or undefined.
//
// A runtime expression in a condition runs up to the next blank or operator character; it may continue with `.` and
// `[]` de-references beyond the grammar of runtime expressions (`$response.body.count`), so only its prefix is checked
// here.

import { errorMessage } from "../../../core/index.ts"
import { quote } from "../../catalog/messages.ts"
import { rootOf } from "./runtime-expression.ts"

type Minor = 0 | 1

type TokenKind = "operator" | "literal" | "word" | "expression"

interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const OPERATORS = ["<=", ">=", "==", "!=", "&&", "||", "<", ">", "!", "(", ")", "[", "]", "."]
const COMPARISONS = new Set(["<", "<=", ">", ">=", "==", "!="])
const NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/u
const WORD = /^[A-Za-z_][A-Za-z0-9_-]*/u
const EXPRESSION = /^\$[^\s<>=!&|()[\]']*/u
const LITERAL_WORDS = new Set(["true", "false", "null"])

/** Thrown inside the parser with the problem's wording. */
class ConditionError extends Error {}

const stringToken = (text: string, at: number): Token => {
  let end = at + 1
  for (;;) {
    const quoteAt = text.indexOf("'", end)
    if (quoteAt < 0) throw new ConditionError(`has a string without its closing "'"`)
    if (text[quoteAt + 1] !== "'") return { kind: "literal", text: text.slice(at, quoteAt + 1) }
    end = quoteAt + 2
  }
}

const expressionToken = (expression: string, minor: Minor): Token => {
  if (rootOf(expression, minor) === undefined)
    throw new ConditionError(`has the unknown runtime expression ${quote(expression)}`)
  return { kind: "expression", text: expression }
}

const tokenAt = (text: string, at: number, minor: Minor): Token => {
  const rest = text.slice(at)
  if (rest.startsWith("'")) return stringToken(text, at)
  const number = NUMBER.exec(rest)?.[0]
  if (number !== undefined) return { kind: "literal", text: number }
  const expression = EXPRESSION.exec(rest)?.[0]
  if (expression !== undefined) return expressionToken(expression, minor)
  const word = WORD.exec(rest)?.[0]
  if (word !== undefined) return { kind: LITERAL_WORDS.has(word) ? "literal" : "word", text: word }
  const operator = OPERATORS.find((op) => rest.startsWith(op))
  if (operator !== undefined) return { kind: "operator", text: operator }
  throw new ConditionError(`has the unexpected character ${quote(rest[0])}`)
}

const tokenize = (text: string, minor: Minor): Token[] => {
  const tokens: Token[] = []
  for (let at = 0; at < text.length;) {
    if (/\s/u.test(text.charAt(at))) at++
    else {
      const token = tokenAt(text, at, minor)
      tokens.push(token)
      at += token.text.length
    }
  }
  return tokens
}

/** A recursive-descent parser of the condition grammar: or, and, not, comparison, de-reference, primary. */
class Parser {
  private at = 0
  private readonly tokens: readonly Token[]

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens
  }

  parse(): void {
    this.or()
    const extra = this.tokens[this.at]
    if (extra !== undefined)
      throw new ConditionError(`has ${quote(extra.text)} where an operator or the end is expected`)
  }

  private peek(text: string): boolean {
    const token = this.tokens[this.at]
    return token?.kind === "operator" && token.text === text
  }

  private expect(text: string): void {
    if (!this.peek(text)) throw new ConditionError(`has no ${quote(text)} where one is expected`)
    this.at++
  }

  private or(): void {
    this.and()
    while (this.peek("||")) {
      this.at++
      this.and()
    }
  }

  private and(): void {
    this.not()
    while (this.peek("&&")) {
      this.at++
      this.not()
    }
  }

  private not(): void {
    if (this.peek("!")) {
      this.at++
      this.not()
      return
    }
    this.comparison()
  }

  private comparison(): void {
    this.dereference()
    const token = this.tokens[this.at]
    if (token?.kind === "operator" && COMPARISONS.has(token.text)) {
      this.at++
      this.dereference()
    }
  }

  private dereference(): void {
    this.primary()
    for (;;) {
      if (this.peek(".")) {
        this.at++
        const name = this.tokens[this.at]
        if (name === undefined || name.kind === "operator" || name.kind === "expression")
          throw new ConditionError('has no property name after "."')
        this.at++
      } else if (this.peek("[")) {
        this.at++
        this.or()
        this.expect("]")
      } else return
    }
  }

  private primary(): void {
    const token = this.tokens[this.at]
    if (token === undefined) throw new ConditionError("ends where a value is expected")
    if (token.kind === "literal" || token.kind === "expression") {
      this.at++
      return
    }
    if (token.kind === "word")
      throw new ConditionError(`has ${quote(token.text)}, which is no literal, operator or runtime expression`)
    if (token.text !== "(") throw new ConditionError(`has ${quote(token.text)} where a value is expected`)
    this.at++
    this.or()
    this.expect(")")
  }
}

/** Why a condition is not a simple condition of the version's runtime expressions; undefined when it is one. */
export const simpleConditionProblem = (condition: string, minor: Minor): string | undefined => {
  try {
    new Parser(tokenize(condition, minor)).parse()
    return undefined
  } catch (error) {
    // the parser throws nothing but `ConditionError`s
    return errorMessage(error)
  }
}
