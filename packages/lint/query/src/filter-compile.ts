// Compiles a filter expression to a closure tree with the semantics of the engine that runs it in Spectral: nimma's
// generated code (`dialect: "nimma"`) or jsonpath-plus (`"fallback"`). No eval, no `new Function`.

import { isObjectLike, type JsonPath } from "@api-spec/lint-core"
import { ExpressionSyntaxError, parseFilterExpression } from "./filter-parser.ts"
import { BINARY, callMethod, member, UNARY } from "./js-ops.ts"
import type { Dialect, ExprNode, FilterProgram, FilterScope } from "./types.ts"

type Eval = (scope: FilterScope) => unknown

interface CompileState {
  readonly dialect: Dialect
  usesContext: boolean
  usesRoot: boolean
  /** Member reads go through `FilterScope.read` when the scope has one (the resolving variant). */
  readonly resolving: boolean
}

const quotedPath = (path: JsonPath): string => {
  let out = "$"
  for (const segment of path) out += typeof segment === "number" ? `[${segment}]` : `['${segment}']`
  return out
}

const barePath = (path: JsonPath): string => {
  let out = "$"
  for (const segment of path) out += /^[0-9*]+$/.test(String(segment)) ? `[${segment}]` : `['${segment}']`
  return out
}

const TYPE_TESTS: Readonly<Record<string, (value: unknown) => boolean>> = {
  "@string": (value) => typeof value === "string",
  "@number": (value) => typeof value === "number",
  "@boolean": (value) => typeof value === "boolean",
  "@scalar": (value) => value === null || typeof value !== "object",
  "@array": (value) => Array.isArray(value),
  "@null": (value) => value === null,
  "@object": (value) => value !== null && typeof value === "object",
  "@integer": (value) => Number.isInteger(value),
}

const contextual = (state: CompileState, name: string): Eval | undefined => {
  const pathString = state.dialect === "nimma" ? quotedPath : barePath
  const table: Readonly<Record<string, Eval>> = {
    // nimma reads its history two entries back, and jsonpath-plus passes the parent of the filtered container
    "@parent": (scope) => scope.ancestor(2),
    "@parentProperty": (scope) => scope.ancestorKey(1),
    "@path": (scope) => pathString(scope.path()),
  }
  const fn = table[name]
  if (fn !== undefined) state.usesContext = true
  return fn
}

const ROOT: Eval = (scope) => scope.root

const SIMPLE_IDENTIFIERS: Readonly<Record<string, Eval>> = {
  "@": (scope) => scope.value,
  "@root": ROOT,
  "@property": (scope) => scope.key,
  undefined: () => undefined,
  index: () => undefined,
}

/** `@`-identifiers and the two plain identifiers nimma defines; anything else is a ReferenceError in nimma. */
const compileIdentifier = (state: CompileState, name: string): Eval => {
  const simple = SIMPLE_IDENTIFIERS[name]
  if (simple === ROOT) state.usesRoot = true
  if (simple !== undefined) return simple
  const test = TYPE_TESTS[name]
  if (test !== undefined) return (scope) => test(scope.value)
  const fn = contextual(state, name)
  if (fn !== undefined) return fn
  if (name.startsWith("@")) throw new ExpressionSyntaxError(`Unsupported shorthand '${name}'`)
  throw new ExpressionSyntaxError(`'${name}' is not defined`)
}

const literalValue = (node: ExprNode): unknown => (node.kind === "literal" ? node.value : undefined)

const compileMethodCall = (state: CompileState, callee: ExprNode & { kind: "member" }, args: Eval[]): Eval => {
  const object = compile(state, callee.object)
  const name = compile(state, callee.property)
  const methodName = literalValue(callee.property)
  const wrap =
    callee.object.kind === "identifier" &&
    callee.object.name === "@property" &&
    typeof methodName === "string" &&
    methodName in String.prototype
  return (scope) => {
    const target = wrap ? String(object(scope)) : object(scope)
    return callMethod(
      target,
      String(name(scope)),
      args.map((arg) => arg(scope)),
    )
  }
}

const compileCall = (state: CompileState, node: ExprNode & { kind: "call" }): Eval => {
  const callee = node.callee
  if (callee.kind === "identifier" && callee.name.startsWith("@")) return compileIdentifier(state, callee.name)
  const args = node.args.map((arg) => compile(state, arg))
  if (callee.kind === "member") return compileMethodCall(state, callee, args)
  throw new ExpressionSyntaxError("Only method calls are supported")
}

const compileMatch = (state: CompileState, node: ExprNode & { kind: "binary" }): Eval => {
  if (node.right.kind !== "literal") throw new ExpressionSyntaxError("Expected string")
  const pattern = node.right.value
  const regexp = new RegExp(pattern instanceof RegExp ? pattern.source : String(pattern))
  const left = compile(state, node.left)
  return (scope) => regexp.test(String(left(scope)))
}

const LAZY: Readonly<Record<string, (left: Eval, right: Eval) => Eval>> = {
  "&&": (left, right) => (scope) => left(scope) && right(scope),
  "||": (left, right) => (scope) => left(scope) || right(scope),
  "??": (left, right) => (scope) => left(scope) ?? right(scope),
  in: (left, right) => (scope) => callMethod(right(scope), "includes", [left(scope)]) === true,
}

const compileBinary = (state: CompileState, node: ExprNode & { kind: "binary" }): Eval => {
  if (node.operator === "~=") return compileMatch(state, node)
  const left = compile(state, node.left)
  const right = compile(state, node.right)
  const lazy = LAZY[node.operator]
  if (lazy !== undefined) return lazy(left, right)
  const op = BINARY[node.operator]
  /* v8 ignore next -- the parser only produces operators of BINARY, LAZY and `~=` */
  if (op === undefined) throw new ExpressionSyntaxError(`Unknown operator ${node.operator}`)
  return (scope) => op(left(scope), right(scope))
}

const compileUnary = (state: CompileState, node: ExprNode & { kind: "unary" }): Eval => {
  const argument = compile(state, node.argument)
  const op = UNARY[node.operator]
  /* v8 ignore next -- the parser only produces operators of UNARY */
  if (op === undefined) throw new ExpressionSyntaxError(`Unknown operator ${node.operator}`)
  return (scope) => op(argument(scope))
}

const compile = (state: CompileState, node: ExprNode): Eval => {
  switch (node.kind) {
    case "literal": {
      const value = node.value
      return () => value
    }
    case "identifier":
      return compileIdentifier(state, node.name)
    case "member": {
      const object = compile(state, node.object)
      const property = compile(state, node.property)
      if (state.resolving)
        return (scope) =>
          scope.read === undefined ? member(object(scope), property(scope)) : scope.read(object(scope), property(scope))
      return (scope) => member(object(scope), property(scope))
    }
    case "call":
      return compileCall(state, node)
    case "unary":
      return compileUnary(state, node)
    case "binary":
      return compileBinary(state, node)
    case "conditional": {
      const test = compile(state, node.test)
      const consequent = compile(state, node.consequent)
      const alternate = compile(state, node.alternate)
      return (scope) => (test(scope) ? consequent(scope) : alternate(scope))
    }
    case "array": {
      const elements = node.elements.map((element) => compile(state, element))
      return (scope) => elements.map((element) => element(scope))
    }
  }
  /* v8 ignore next -- the switch above is exhaustive */
  throw new Error("unreachable")
}

const isIdentifier = (node: ExprNode, name: string): boolean => node.kind === "identifier" && node.name === name

/** `@.name` (a property that is `undefined` on every primitive), or a member or method call chained on one. */
const readsObjectMember = (node: ExprNode): boolean => {
  if (node.kind === "call") return node.callee.kind === "member" && readsObjectMember(node.callee.object)
  if (node.kind !== "member") return false
  if (!isIdentifier(node.object, "@")) return readsObjectMember(node.object)
  const name = literalValue(node.property)
  return typeof name === "string" && name !== "length" && name !== "constructor" && !/^\d+$/.test(name)
}

const isNullish = (node: ExprNode): boolean =>
  (node.kind === "literal" && node.value == null) ||
  (node.kind === "unary" && node.operator === "void") ||
  isIdentifier(node, "undefined")

const comparesObjectMember = (node: ExprNode & { kind: "binary" }): boolean => {
  const [read, other] = readsObjectMember(node.left) ? [node.left, node.right] : [node.right, node.left]
  if (!readsObjectMember(read)) return false
  if (node.operator === "===" || node.operator === "==") return other.kind === "literal" && other.value != null
  return (node.operator === "!==" || node.operator === "!=") && isNullish(other)
}

/** True when the expression, as a condition, can only hold for a non-null object or array `@`. */
export const impliesObject = (node: ExprNode): boolean => {
  if (readsObjectMember(node)) return true
  if (node.kind !== "binary") return false
  if (node.operator === "&&") return impliesObject(node.left) || impliesObject(node.right)
  if (node.operator === "||") return impliesObject(node.left) && impliesObject(node.right)
  return comparesObjectMember(node)
}

const keyLiteral = (node: ExprNode & { kind: "binary" }): unknown => {
  if (isIdentifier(node.left, "@property")) return literalValue(node.right)
  return isIdentifier(node.right, "@property") ? literalValue(node.left) : undefined
}

/** The key of a top-level `@property === 'x'` conjunct (`==` only when no number key can equal `x`). */
export const keyEquality = (node: ExprNode): string | undefined => {
  if (node.kind !== "binary") return undefined
  if (node.operator === "&&") return keyEquality(node.left) ?? keyEquality(node.right)
  const key = keyLiteral(node)
  if (typeof key !== "string") return undefined
  if (node.operator === "===") return key
  return node.operator === "==" && Number.isNaN(Number(key)) ? key : undefined
}

const safely =
  (run: Eval) =>
  (scope: FilterScope): boolean => {
    try {
      return Boolean(run(scope))
    } catch {
      return false
    }
  }

/** Compiles a filter expression. Throws `ExpressionSyntaxError` for what the dialect cannot run. */
export const compileFilter = (source: string, dialect: Dialect): FilterProgram => {
  const ast = parseFilterExpression(source)
  const state: CompileState = { dialect, usesContext: false, usesRoot: false, resolving: false }
  const run = safely(compile(state, ast))
  let resolving: ((scope: FilterScope) => boolean) | undefined
  return {
    source,
    run,
    objectOnly: impliesObject(ast),
    keyEq: keyEquality(ast),
    usesContext: state.usesContext,
    usesRoot: state.usesRoot,
    resolving: () => (resolving ??= resolvingRun(compile({ ...state, resolving: true }, ast))),
  }
}

/** The resolving variant: an error of `FilterScope.read` (a value it cannot read) is not the filter's own. */
const resolvingRun =
  (run: Eval) =>
  (scope: FilterScope): boolean => {
    try {
      return Boolean(run(scope))
    } catch (error) {
      if (error instanceof NeedsValue) throw error
      return false
    }
  }

/** Thrown by a `FilterScope.read` that cannot read a member here: the caller evaluates the filter another way. */
export class NeedsValue extends Error {}

/** A program that holds for every non-null object or array (`$..`). */
export const CONTAINERS: FilterProgram = {
  source: "@object()",
  run: (scope) => isObjectLike(scope.value),
  objectOnly: true,
  keyEq: undefined,
  usesContext: false,
  usesRoot: false,
  resolving: () => CONTAINERS.run,
}
