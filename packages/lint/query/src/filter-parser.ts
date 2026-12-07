// Parser for JSONPath filter expressions, following jsep 1.6 as nimma 0.2.3 configures it (`@` identifiers, `void`,
// `in`, `~=`, regular expression literals, the conditional operator). Compound expressions and `this` are rejected.

import { errorMessage } from "@api-spec/lint-core"
import { regExpEnd } from "./scan.ts"
import type { ExprNode } from "./types.ts"

export class ExpressionSyntaxError extends Error {
  override readonly name = "ExpressionSyntaxError"
}

/** Binary operators and their jsep precedence (higher binds tighter). */
const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
  "||": 1,
  "??": 1,
  "&&": 2,
  "|": 3,
  "^": 4,
  "&": 5,
  "==": 6,
  "!=": 6,
  "===": 6,
  "!==": 6,
  "<": 7,
  ">": 7,
  "<=": 7,
  ">=": 7,
  "<<": 8,
  ">>": 8,
  ">>>": 8,
  "+": 9,
  "-": 9,
  "*": 10,
  "/": 10,
  "%": 10,
  "**": 11,
  in: 12,
  "~=": 20,
}
/** `[operator, precedence]`, longest operators first so that `===` wins over `==`. */
const BINARY_OPERATORS = Object.entries(BINARY_PRECEDENCE).sort(([a], [b]) => b.length - a.length)
const UNARY_OPERATORS = ["void", "-", "!", "~", "+"]
const LITERALS: Readonly<Record<string, unknown>> = { true: true, false: false, null: null }
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v" }

const isIdentifierStart = (ch: string): boolean => /[A-Za-z$_@]/.test(ch) || ch.charCodeAt(0) >= 128
const isIdentifierPart = (ch: string): boolean => isIdentifierStart(ch) || /[0-9]/.test(ch)
const isDigit = (ch: string): boolean => ch >= "0" && ch <= "9"

interface Cursor {
  readonly src: string
  pos: number
}

const fail = (cur: Cursor, message: string): never => {
  throw new ExpressionSyntaxError(`${message} at character ${cur.pos} of "${cur.src}"`)
}

const peek = (cur: Cursor, offset = 0): string => cur.src.charAt(cur.pos + offset)

const skipSpaces = (cur: Cursor): void => {
  while (/[ \t\n\r]/.test(peek(cur))) cur.pos++
}

/** True when the word operator `op` starts at the cursor and is not the prefix of a longer identifier. */
const wordAt = (cur: Cursor, op: string): boolean =>
  cur.src.startsWith(op, cur.pos) && (!isIdentifierStart(op) || !isIdentifierPart(peek(cur, op.length)))

const readIdentifier = (cur: Cursor): string => {
  const start = cur.pos
  while (isIdentifierPart(peek(cur))) cur.pos++
  return cur.src.slice(start, cur.pos)
}

const readDigits = (cur: Cursor): string => {
  const start = cur.pos
  while (isDigit(peek(cur))) cur.pos++
  return cur.src.slice(start, cur.pos)
}

const readNumber = (cur: Cursor): ExprNode => {
  let text = readDigits(cur)
  if (peek(cur) === ".") {
    cur.pos++
    text += `.${readDigits(cur)}`
  }
  if (peek(cur) === "e" || peek(cur) === "E") {
    cur.pos++
    const sign = peek(cur) === "+" || peek(cur) === "-" ? cur.src.charAt(cur.pos++) : ""
    const exponent = readDigits(cur)
    if (exponent === "") fail(cur, "Expected exponent")
    text += `e${sign}${exponent}`
  }
  if (isIdentifierStart(peek(cur))) fail(cur, "Variable names cannot start with a number")
  return { kind: "literal", value: Number(text) }
}

const readString = (cur: Cursor): ExprNode => {
  const quote = peek(cur)
  let value = ""
  cur.pos++
  while (cur.pos < cur.src.length && peek(cur) !== quote) {
    let ch = cur.src.charAt(cur.pos++)
    if (ch === "\\") {
      const next = cur.src.charAt(cur.pos++)
      ch = ESCAPES[next] ?? next
    }
    value += ch
  }
  if (peek(cur) !== quote) fail(cur, "Unclosed quote")
  cur.pos++
  return { kind: "literal", value }
}

const readRegExp = (cur: Cursor): ExprNode => {
  const end = regExpEnd(cur.src, cur.pos + 1)
  if (end < 0) fail(cur, "Unclosed regular expression")
  const pattern = cur.src.slice(cur.pos + 1, end)
  cur.pos = end + 1
  const flagsStart = cur.pos
  while (/[A-Za-z0-9]/.test(peek(cur))) cur.pos++
  try {
    return { kind: "literal", value: new RegExp(pattern, cur.src.slice(flagsStart, cur.pos)) }
  } catch (error) {
    return fail(cur, errorMessage(error))
  }
}

const expectChar = (cur: Cursor, ch: string, message: string): void => {
  skipSpaces(cur)
  if (peek(cur) !== ch) fail(cur, message)
  cur.pos++
}

const readList = (cur: Cursor, close: string): ExprNode[] => {
  const items: ExprNode[] = []
  skipSpaces(cur)
  while (peek(cur) !== close) {
    if (items.length > 0) {
      if (peek(cur) !== ",") fail(cur, `Expected , or ${close}`)
      cur.pos++
    }
    items.push(parseExpression(cur))
    skipSpaces(cur)
  }
  cur.pos++
  return items
}

const readIdentifierNode = (cur: Cursor): ExprNode => {
  const name = readIdentifier(cur)
  if (Object.hasOwn(LITERALS, name)) return { kind: "literal", value: LITERALS[name] }
  if (name === "this") fail(cur, "`this` is not supported")
  return { kind: "identifier", name }
}

const PRIMARY: Readonly<Record<string, (cur: Cursor) => ExprNode>> = {
  "'": readString,
  '"': readString,
  "/": readRegExp,
  "[": (cur) => {
    cur.pos++
    return { kind: "array", elements: readList(cur, "]") }
  },
  "(": (cur) => {
    cur.pos++
    const inner = parseExpression(cur)
    expectChar(cur, ")", "Unclosed (")
    return inner
  },
}

const readPrimary = (cur: Cursor): ExprNode => {
  const ch = peek(cur)
  if (isDigit(ch) || (ch === "." && isDigit(peek(cur, 1)))) return readNumber(cur)
  const reader = PRIMARY[ch]
  if (reader !== undefined) return reader(cur)
  if (isIdentifierStart(ch)) return readIdentifierNode(cur)
  return fail(cur, ch === "" ? "Unexpected end of expression" : `Unexpected "${ch}"`)
}

const readMemberName = (cur: Cursor): ExprNode => {
  skipSpaces(cur)
  const name = readIdentifier(cur)
  if (name === "" || !isIdentifierStart(name.charAt(0))) fail(cur, "Expected a property name")
  return { kind: "literal", value: name }
}

/** Member accesses and calls after a primary expression. */
const readPostfix = (cur: Cursor, start: ExprNode): ExprNode => {
  let node = start
  for (;;) {
    skipSpaces(cur)
    const ch = peek(cur)
    if (ch !== "." && ch !== "[" && ch !== "(") return node
    cur.pos++
    if (ch === ".") node = { kind: "member", object: node, property: readMemberName(cur) }
    else if (ch === "(") node = { kind: "call", callee: node, args: readList(cur, ")") }
    else {
      const property = parseExpression(cur)
      expectChar(cur, "]", "Unclosed [")
      node = { kind: "member", object: node, property }
    }
  }
}

const readToken = (cur: Cursor): ExprNode => {
  skipSpaces(cur)
  const unary = UNARY_OPERATORS.find((op) => wordAt(cur, op))
  if (unary !== undefined) {
    cur.pos += unary.length
    return { kind: "unary", operator: unary, argument: readToken(cur) }
  }
  return readPostfix(cur, readPrimary(cur))
}

const readBinaryOperator = (cur: Cursor): readonly [string, number] | undefined => {
  skipSpaces(cur)
  const entry = BINARY_OPERATORS.find(([candidate]) => wordAt(cur, candidate))
  if (entry !== undefined) cur.pos += entry[0].length
  return entry
}

/** Precedence climbing as jsep does it; `**` is right-associative. */
const readBinary = (cur: Cursor, minPrecedence: number): ExprNode => {
  let left = readToken(cur)
  for (;;) {
    const save = cur.pos
    const entry = readBinaryOperator(cur)
    if (entry === undefined || entry[1] < minPrecedence) {
      cur.pos = save
      return left
    }
    const [operator, precedence] = entry
    const right = readBinary(cur, operator === "**" ? precedence : precedence + 1)
    left = { kind: "binary", operator, left, right }
  }
}

const parseExpression = (cur: Cursor): ExprNode => {
  const test = readBinary(cur, 1)
  skipSpaces(cur)
  if (peek(cur) !== "?") return test
  cur.pos++
  const consequent = parseExpression(cur)
  expectChar(cur, ":", "Expected :")
  return { kind: "conditional", test, consequent, alternate: parseExpression(cur) }
}

/** Parses a filter expression (the text inside `[?( )]`). Throws `ExpressionSyntaxError`. */
export const parseFilterExpression = (source: string): ExprNode => {
  const cur: Cursor = { src: source, pos: 0 }
  const node = parseExpression(cur)
  skipSpaces(cur)
  if (cur.pos < source.length) fail(cur, `Unexpected "${peek(cur)}"`)
  return node
}
