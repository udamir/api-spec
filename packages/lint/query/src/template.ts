// Spectral's message template expressions (`#{{...}}`): its blocklist and rewriting, then a subset of expr-eval's
// grammar (the parser Spectral evaluates them with), evaluated without eval.

import { itemAt } from "@api-spec/lint-core"
import { BINARY, member } from "./js-ops.ts"
import type { ExprNode } from "./types.ts"

type Vars = Readonly<Record<string, unknown>>
type Token = { readonly type: "number" | "string" | "name" | "op" | "eof"; readonly value: string | number }

const BLOCKED = /constructor|process|require|global|mainModule|fs|child_process/
const PROTOTYPE_ACCESS = /^__proto__|prototype|constructor$/
const ESCAPES: Readonly<Record<string, string>> = { "'": "'", '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f" }
const MORE_ESCAPES: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t" }
const OPERATORS = [
  "||",
  "==",
  "!=",
  "<=",
  ">=",
  "<",
  ">",
  "-",
  "*",
  "/",
  "%",
  "^",
  "?",
  ":",
  ".",
  ",",
  "(",
  ")",
  "[",
  "]",
]
const NAMED_OPERATORS = new Set(["and", "or", "not", "in"])
const CONSTANTS: Readonly<Record<string, unknown>> = { true: true, false: false, E: Math.E, PI: Math.PI }

const unescapeString = (raw: string): string =>
  raw.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_match: string, code: string) => {
    if (code.length === 5) return String.fromCharCode(Number.parseInt(code.slice(1), 16))
    const out = ESCAPES[code] ?? MORE_ESCAPES[code]
    if (out === undefined) throw new SyntaxError(`Illegal escape sequence: "\\${code}"`)
    return out
  })

const readString = (src: string, start: number): [Token, number] => {
  const quote = src.charAt(start)
  let end = src.indexOf(quote, start + 1)
  while (end > 0 && src.charAt(end - 1) === "\\") end = src.indexOf(quote, end + 1)
  if (end < 0) throw new SyntaxError("Unterminated string")
  return [{ type: "string", value: unescapeString(src.slice(start + 1, end)) }, end + 1]
}

const readWord = (text: string): Token => {
  if (NAMED_OPERATORS.has(text)) return { type: "op", value: text }
  return { type: "name", value: text }
}

const NUMBER = /^(?:0x[0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/
const WORD = /^[A-Za-z_$][A-Za-z0-9_]*/

const readOperator = (rest: string, pos: number): [Token, number] => {
  const op = OPERATORS.find((candidate) => rest.startsWith(candidate))
  if (op === undefined) throw new SyntaxError(`Unknown character "${rest.charAt(0)}"`)
  return [{ type: "op", value: op }, pos + op.length]
}

const readToken = (src: string, pos: number): [Token, number] => {
  const rest = src.slice(pos)
  const number = NUMBER.exec(rest)?.[0]
  if (number !== undefined) return [{ type: "number", value: Number(number) }, pos + number.length]
  if (rest.startsWith("'") || rest.startsWith('"')) return readString(src, pos)
  const word = WORD.exec(rest)?.[0]
  if (word !== undefined) return [readWord(word), pos + word.length]
  return readOperator(rest, pos)
}

const tokenize = (src: string): Token[] => {
  const tokens: Token[] = []
  let pos = 0
  for (;;) {
    while (/\s/.test(src.charAt(pos))) pos++
    if (pos >= src.length) return [...tokens, { type: "eof", value: "" }]
    const [token, next] = readToken(src, pos)
    tokens.push(token)
    pos = next
  }
}

class Parser {
  private index = 0
  private readonly tokens: readonly Token[]

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens
  }

  private get current(): Token {
    return itemAt(this.tokens, this.index)
  }

  private accept(...ops: string[]): string | undefined {
    const token = this.current
    if (token.type !== "op" || typeof token.value !== "string" || !ops.includes(token.value)) return undefined
    this.index++
    return token.value
  }

  private expect(op: string): void {
    if (this.accept(op) === undefined) throw new SyntaxError(`Expected "${op}"`)
  }

  parse(): ExprNode {
    const node = this.conditional()
    if (this.current.type !== "eof") throw new SyntaxError(`Unexpected "${this.current.value}"`)
    return node
  }

  private conditional(): ExprNode {
    let node = this.binary(0)
    while (this.accept("?") !== undefined) {
      const consequent = this.conditional()
      this.expect(":")
      node = { kind: "conditional", test: node, consequent, alternate: this.conditional() }
    }
    return node
  }

  private binary(level: number): ExprNode {
    const ops = LEVELS[level]
    if (ops === undefined) return this.factor()
    let node = this.binary(level + 1)
    for (let op = this.accept(...ops); op !== undefined; op = this.accept(...ops))
      node = { kind: "binary", operator: op, left: node, right: this.binary(level + 1) }
    return node
  }

  private factor(): ExprNode {
    const op = this.accept("-", "not")
    if (op !== undefined) return { kind: "unary", operator: op, argument: this.factor() }
    const base = this.postfix()
    if (this.accept("^") === undefined) return base
    return { kind: "binary", operator: "^", left: base, right: this.factor() }
  }

  private postfix(): ExprNode {
    let node = this.atom()
    for (let op = this.accept(".", "[", "("); op !== undefined; op = this.accept(".", "[", "(")) {
      if (op === "(") node = { kind: "call", callee: node, args: this.list(")") }
      else if (op === "[") {
        node = {
          kind: "member",
          object: node,
          property: { kind: "unary", operator: "index", argument: this.conditional() },
        }
        this.expect("]")
      } else node = { kind: "member", object: node, property: { kind: "literal", value: this.name() } }
    }
    return node
  }

  private name(): string {
    const token = this.current
    if (token.type !== "name") throw new SyntaxError("Expected a name")
    this.index++
    return String(token.value)
  }

  private list(close: string): ExprNode[] {
    const items: ExprNode[] = []
    while (this.accept(close) === undefined) {
      if (items.length > 0) this.expect(",")
      items.push(this.conditional())
    }
    return items
  }

  private atom(): ExprNode {
    const token = this.current
    if (token.type === "number" || token.type === "string") {
      this.index++
      return { kind: "literal", value: token.value }
    }
    if (token.type === "name") {
      this.index++
      const name = String(token.value)
      return Object.hasOwn(CONSTANTS, name) ? { kind: "literal", value: CONSTANTS[name] } : { kind: "identifier", name }
    }
    if (this.accept("(") !== undefined) {
      const inner = this.conditional()
      this.expect(")")
      return inner
    }
    if (this.accept("[") !== undefined) return { kind: "array", elements: this.list("]") }
    throw new SyntaxError(`Unexpected "${token.value}"`)
  }
}

/** expr-eval's binary precedence levels, lowest first. */
const LEVELS: readonly (readonly string[])[] = [
  ["or"],
  ["and"],
  ["==", "!=", "<", "<=", ">=", ">", "in"],
  ["-", "||"],
  ["*", "/", "%"],
]

const BUILTINS: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
  concat: (...args) => args.map(String).join(""),
  toUpperCase: (value) => String(value).toUpperCase(),
}

const contains = (list: unknown, item: unknown): boolean => {
  if (typeof list === "string") return typeof item === "string" && item.length === 1 && list.includes(item)
  return Array.isArray(list) && list.some((entry) => entry === item)
}

const concatLists = (a: readonly unknown[], b: readonly unknown[]): unknown[] => [...a, ...b]

const TEMPLATE_BINARY: Readonly<Record<string, (a: unknown, b: unknown) => unknown>> = {
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  in: (a, b) => contains(b, a),
  "||": (a, b) => (Array.isArray(a) && Array.isArray(b) ? concatLists(a, b) : String(a) + String(b)),
  "^": (a, b) => Number(a) ** Number(b),
}

const UNARY_TEMPLATE: Readonly<Record<string, (value: unknown) => unknown>> = {
  "-": (value) => -Number(value),
  not: (value) => !value,
  index: (value) => Number(value) | 0,
}

const lookup = (name: string, vars: Vars): unknown => {
  if (PROTOTYPE_ACCESS.test(name)) throw new Error("prototype access detected")
  const builtin = BUILTINS[name]
  if (builtin !== undefined) return builtin
  const value = Object.hasOwn(vars, name) ? vars[name] : undefined
  if (value === undefined) throw new Error(`undefined variable: ${name}`)
  return value
}

const readMember = (object: unknown, property: unknown): unknown => {
  if (typeof property === "string" && PROTOTYPE_ACCESS.test(property)) throw new Error("prototype access detected")
  return member(object, property)
}

const call = (callee: unknown, args: unknown[]): unknown => {
  if (typeof callee !== "function") throw new TypeError("Is not an allowed function.")
  const result: unknown = Reflect.apply(callee, undefined, args)
  return result
}

const evaluateBinary = (node: ExprNode & { kind: "binary" }, vars: Vars): unknown => {
  const left = evaluate(node.left, vars)
  if (node.operator === "and") return left ? Boolean(evaluate(node.right, vars)) : false
  if (node.operator === "or") return left ? true : Boolean(evaluate(node.right, vars))
  const op = TEMPLATE_BINARY[node.operator] ?? BINARY[node.operator]
  /* v8 ignore next -- the parser only produces operators of the two tables, `and` and `or` */
  if (op === undefined) throw new SyntaxError(`Unknown operator ${node.operator}`)
  return op(left, evaluate(node.right, vars))
}

const evaluateUnary = (node: ExprNode & { kind: "unary" }, vars: Vars): unknown => {
  const op = UNARY_TEMPLATE[node.operator]
  /* v8 ignore next -- the parser only produces operators of UNARY_TEMPLATE */
  if (op === undefined) throw new SyntaxError(`Unknown operator ${node.operator}`)
  return op(evaluate(node.argument, vars))
}

const evaluate = (node: ExprNode, vars: Vars): unknown => {
  switch (node.kind) {
    case "literal":
      return node.value
    case "identifier":
      return lookup(node.name, vars)
    case "member":
      return readMember(evaluate(node.object, vars), evaluate(node.property, vars))
    case "call":
      return call(
        evaluate(node.callee, vars),
        node.args.map((arg) => evaluate(arg, vars)),
      )
    case "unary":
      return evaluateUnary(node, vars)
    case "binary":
      return evaluateBinary(node, vars)
    case "conditional":
      return evaluate(evaluate(node.test, vars) ? node.consequent : node.alternate, vars)
    case "array":
      return node.elements.map((element) => evaluate(element, vars))
  }
  /* v8 ignore next -- the switch above is exhaustive */
  throw new Error("unreachable")
}

/** Spectral's rewriting before evaluation: `x.toUpperCase()` → `toUpperCase(x)`, `+` → `,`, all inside `concat()`. */
export const rewriteTemplateExpression = (source: string): string =>
  source
    .trim()
    .replace(/(\S+)\.toUpperCase\(\)/g, "toUpperCase($1)")
    .replace(/\s*\+\s*/g, ",")
    .replace(/^(.+)$/, "concat($1)")

/**
 * Compiles the expression of a `#{{...}}` message placeholder, as Spectral's message replacer does. `null` when the
 * expression is blocked or does not parse (Spectral then prints ""). The returned function throws when evaluation
 * fails (an undefined variable, a call of a non-function): print "" then too. `concat` and `toUpperCase` are built
 * in; everything else, functions such as `print` included, comes from `vars`.
 */
export const compileTemplateExpression = (source: string): ((vars: Vars) => unknown) | null => {
  if (BLOCKED.test(source)) return null
  try {
    const ast = new Parser(tokenize(rewriteTemplateExpression(source))).parse()
    return (vars) => evaluate(ast, vars)
  } catch {
    return null
  }
}
