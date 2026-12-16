// A filter of a path step (`?(@.in == 'query' && @property != 'x')`) as `when` checks of a declarative rule: the
// expression is parsed by the expression parser `jsep` (with `@`-names, regular-expression literals and the `in`
// operator) and lowered: `&&` joins checks, `||` of equalities on one subject becomes `enum`, `!` becomes `not`, a
// comparison of a member of `@` (or of its key, `@property`) with a literal becomes `const`/`defined`/`undefined`,
// `.match(/…/)` becomes `pattern`, `in [..]` becomes `enum`, and a bare member becomes `truthy`. Anything else fails.

import jsep from "jsep"
import regex from "@jsep-plugin/regex"

/** A check object of a declarative rule. */
export type Check = Readonly<Record<string, unknown>>

/** A lowering's checks, or why the filter has none. */
export type Lowering = { readonly checks: readonly Check[] } | { readonly failure: string }

/** Thrown inside the lowering; turned into a `failure`. */
class Unsupported extends Error {}

type Node = jsep.Expression

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"

/** The child expression of a node's member (the parser gives every member this code reads). */
const child = (node: Node, key: string): Node => {
  const value = node[key]
  /* v8 ignore next -- the parser's nodes have the members their type names */
  return isNode(value) ? value : { type: "Literal", value: undefined }
}

/** The child expressions of a node's list member. */
const children = (node: Node, key: string): Node[] => {
  const value = node[key]
  return [value].flat().flatMap((item: unknown) => (isNode(item) ? [item] : []))
}

/** A string member of a node (`""` when it is not a string). */
const stringOf = (node: Node, key: string): string => {
  const value = node[key]
  /* v8 ignore next -- names and operators of the parser's nodes are strings */
  return typeof value === "string" ? value : ""
}

/** Parses with the configuration filters need, then restores the parser's shared configuration. */
const parse = (text: string): Node => {
  jsep.plugins.register(regex)
  const addChar = !jsep.additional_identifier_chars.has("@")
  const addIn = !Object.hasOwn(jsep.binary_ops, "in")
  if (addChar) jsep.addIdentifierChar("@")
  if (addIn) jsep.addBinaryOp("in", 7)
  try {
    return jsep(text)
  } finally {
    if (addChar) jsep.removeIdentifierChar("@")
    if (addIn) jsep.removeBinaryOp("in")
  }
}

/** The subject of a check: the node (`{}`), a member path of it, or its key. */
type Subject = Readonly<Record<string, string>>

const fieldText = (names: readonly string[]): string =>
  names.some((name) => name.includes(".") || name.includes("/"))
    ? names.map((name) => `/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`).join("")
    : names.join(".")

/** The member names of `@.a.b` / `@['a']`; undefined for an expression that is not a member of `@`. */
const memberNames = (node: Node): string[] | undefined => {
  if (node.type === "Identifier") return node["name"] === "@" ? [] : undefined
  if (node.type !== "MemberExpression") return undefined
  const object = memberNames(child(node, "object"))
  if (object === undefined) return undefined
  const property = child(node, "property")
  if (node["computed"] === true) {
    if (property.type !== "Literal" || typeof property["value"] !== "string")
      throw new Unsupported("a computed member that is not a string")
    return [...object, property["value"]]
  }
  return [...object, stringOf(property, "name")]
}

/** The subject an expression names; undefined when it names none. */
const subjectOf = (node: Node): Subject | undefined => {
  if (node.type === "Identifier") {
    const name = stringOf(node, "name")
    if (name === "@property") return { field: "@key" }
    if (name.startsWith("@") && name !== "@") throw new Unsupported(`the selector "${name}"`)
  }
  const names = memberNames(node)
  if (names === undefined) return undefined
  return names.length === 0 ? {} : { field: fieldText(names) }
}

const isLiteral = (node: Node): boolean =>
  node.type === "Literal" || (node.type === "Identifier" && node["name"] === "undefined")

const literalValue = (node: Node): unknown => (node.type === "Literal" ? node["value"] : undefined)

const requireSubject = (node: Node): Subject => {
  const subject = subjectOf(node)
  if (subject === undefined) throw new Unsupported("an expression that names no member of the current node")
  return subject
}

const EQUAL: ReadonlySet<string> = new Set(["==", "==="])
const NOT_EQUAL: ReadonlySet<string> = new Set(["!=", "!=="])

const comparison = (operator: string, left: Node, right: Node): Check => {
  const [subjectNode, literal] = isLiteral(right) ? [left, right] : [right, left]
  if (!isLiteral(literal)) throw new Unsupported("a comparison of two members")
  const subject = requireSubject(subjectNode)
  const value = literalValue(literal)
  const absent = value === null || value === undefined
  if (EQUAL.has(operator)) return absent ? { ...subject, undefined: true } : { ...subject, const: value }
  return absent ? { ...subject, defined: true } : { not: { ...subject, const: value } }
}

const arrayValues = (node: Node): unknown[] => {
  if (node.type !== "ArrayExpression") throw new Unsupported(`"in" with something other than a list`)
  return children(node, "elements").map((element) => {
    if (element.type !== "Literal") throw new Unsupported(`"in" with a list of something other than literals`)
    return element["value"]
  })
}

const inCheck = (left: Node, right: Node): Check => {
  if (left.type === "Literal" && typeof left["value"] === "string") {
    const names = memberNames(right)
    if (names === undefined) throw new Unsupported(`"in" on something other than a member of the current node`)
    return { field: fieldText([...names, left["value"]]), defined: true }
  }
  return { ...requireSubject(left), enum: arrayValues(right) }
}

/** The pattern of a `.match()` argument: a regular-expression literal or a string. */
const patternOf = (node: Node): string => {
  const value = node.type === "Literal" ? node["value"] : undefined
  if (value instanceof RegExp) return value.flags === "" ? value.source : `/${value.source}/${value.flags}`
  if (typeof value === "string") return value
  throw new Unsupported("a match with something other than a regular expression")
}

const callCheck = (node: Node): Check => {
  const callee = child(node, "callee")
  const args = children(node, "arguments")
  if (callee.type !== "MemberExpression" || callee["computed"] === true) throw new Unsupported("a function call")
  const name = stringOf(child(callee, "property"), "name")
  if (name !== "match" || args.length !== 1) throw new Unsupported(`the function "${name}"`)
  const [pattern] = args.map(patternOf)
  return { ...requireSubject(child(callee, "object")), pattern }
}

/** `a == x || a == y` (one subject): `enum`. */
const alternatives = (node: Node): Check => {
  const checks = [child(node, "left"), child(node, "right")].flatMap(lower)
  const stripped = checks.map(({ const: _value, enum: _values, ...subject }) => subject)
  const subjects = stripped.map((subject) => JSON.stringify(subject))
  const values = checks.flatMap((check): unknown[] => {
    if ("const" in check) return [check["const"]]
    const list = check["enum"]
    return Array.isArray(list) ? list.map((item: unknown) => item) : [undefined]
  })
  if (new Set(subjects).size !== 1 || values.includes(undefined) || checks.some((check) => "not" in check))
    throw new Unsupported(`"||" of anything but values of one member`)
  return Object.fromEntries([...stripped.slice(0, 1).flatMap((subject) => Object.entries(subject)), ["enum", values]])
}

const binary = (node: Node): Check[] => {
  const operator = stringOf(node, "operator")
  const left = child(node, "left")
  const right = child(node, "right")
  if (operator === "&&") return [...lower(left), ...lower(right)]
  if (operator === "||") return [alternatives(node)]
  if (EQUAL.has(operator) || NOT_EQUAL.has(operator)) return [comparison(operator, left, right)]
  if (operator === "in") return [inCheck(left, right)]
  throw new Unsupported(`the operator "${operator}"`)
}

const negation = (node: Node): Check[] => {
  const inner = lower(child(node, "argument"))
  if (inner.length !== 1) throw new Unsupported(`"!" of several conditions`)
  const [check = {}] = inner
  if (!("truthy" in check)) return [{ not: check }]
  const { truthy: _truthy, ...subject } = check
  return [{ ...subject, falsy: true }]
}

function lower(node: Node): Check[] {
  if (node.type === "BinaryExpression") return binary(node)
  if (node.type === "UnaryExpression" && node["operator"] === "!") return negation(node)
  if (node.type === "CallExpression") return [callCheck(node)]
  const subject = subjectOf(node)
  if (subject !== undefined) return [{ ...subject, truthy: true }]
  throw new Unsupported(`the expression "${node.type}"`)
}

/** The `when` checks of a filter expression (the text inside `?(…)`). */
export const lowerFilter = (text: string): Lowering => {
  try {
    return { checks: lower(parse(text)) }
  } catch (error) {
    const reason = error instanceof Unsupported ? error.message : "an expression the parser cannot read"
    return { failure: `the filter "${text}" uses ${reason}` }
  }
}
