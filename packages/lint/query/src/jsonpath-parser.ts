// Parser for Spectral's JSONPath dialect: nimma 0.2.3's PEG grammar (strict mode), and a lenient mode for the
// expressions nimma hands to jsonpath-plus (filters with any characters, member names with any characters).

import type { Segment } from "@api-spec/lint-core"
import { regExpEnd } from "./scan.ts"

/** A node of the grammar, before lowering. `deep` is set by `..` and by nimma's `.[` (which means `..[`). */
export type RawNode =
  | { readonly type: "member"; readonly deep: boolean; readonly value: Segment }
  | { readonly type: "union"; readonly deep: boolean; readonly values: readonly Segment[] }
  | { readonly type: "wildcard"; readonly deep: boolean }
  | { readonly type: "filter"; readonly deep: boolean; readonly source: string }
  | { readonly type: "slice"; readonly deep: boolean; readonly values: readonly [number, number, number] }

export type Modifier = "~" | "^"

export interface RawPath {
  readonly nodes: readonly RawNode[]
  /** Trailing `~` and `^`, in source order. */
  readonly modifiers: readonly Modifier[]
  /** `$..` alone (nimma's AllParentExpression). */
  readonly allParents: boolean
}

export class JsonPathSyntaxError extends Error {
  override readonly name = "JsonPathSyntaxError"
}

interface Cursor {
  readonly src: string
  readonly lenient: boolean
  pos: number
}

type NodeShape = { readonly type: "member"; readonly value: Segment } | DistributiveOmit<RawNode, "deep">
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

const STRICT_NAME = /^[A-Za-z0-9$_-]+/
const LENIENT_NAME = /^[^.[\]()'"~^*?,@`\s]+/
const SCRIPT_TOKEN = /[A-Za-z0-9 \t$@.,_=<>!|&+~%^*/;\-[\]]/

const peek = (cur: Cursor, offset = 0): string => cur.src.charAt(cur.pos + offset)

const take = (cur: Cursor, text: string): boolean => {
  if (!cur.src.startsWith(text, cur.pos)) return false
  cur.pos += text.length
  return true
}

const match = (cur: Cursor, pattern: RegExp): string | undefined => {
  const found = pattern.exec(cur.src.slice(cur.pos))?.[0]
  if (found !== undefined) cur.pos += found.length
  return found
}

/** nimma's MemberIdentifier: a name (a safe integer becomes a number) or a quoted string without escapes. */
const readMemberIdentifier = (cur: Cursor): Segment | undefined => {
  const name = match(cur, STRICT_NAME)
  if (name !== undefined) return Number.isSafeInteger(Number(name)) ? Number(name) : name
  const quote = peek(cur)
  if (quote !== "'" && quote !== '"') return undefined
  const end = cur.src.indexOf(quote, cur.pos + 1)
  if (end < 0) return undefined
  const value = cur.src.slice(cur.pos + 1, end)
  cur.pos = end + 1
  return value
}

/** Skips a quoted string; lenient mode honours backslash escapes. */
const skipString = (cur: Cursor): boolean => {
  const quote = peek(cur)
  let i = cur.pos + 1
  while (i < cur.src.length && cur.src.charAt(i) !== quote) i += cur.lenient && cur.src.charAt(i) === "\\" ? 2 : 1
  if (i >= cur.src.length) return false
  cur.pos = i + 1
  return true
}

const REGEXP_PREFIX = /[(,=:[!&|?{};~]$/

/** Lenient mode: a `/` where an operand starts opens a regular expression literal, skipped as a whole. */
const skipRegExp = (cur: Cursor, start: number): boolean => {
  if (!cur.lenient || !REGEXP_PREFIX.test(cur.src.slice(start, cur.pos).trimEnd() || "(")) return false
  const end = regExpEnd(cur.src, cur.pos + 1)
  if (end < 0) return false
  cur.pos = end + 1
  return true
}

/** One element of a filter script: a token character, a string, a regular expression or a balanced call. */
const skipScriptElement = (cur: Cursor, start: number): boolean => {
  const ch = peek(cur)
  if (ch === "'" || ch === '"') return skipString(cur)
  if (ch === "/" && skipRegExp(cur, start)) return true
  if (ch === "(") {
    cur.pos++
    skipScript(cur, start)
    return take(cur, ")")
  }
  if (ch === "" || ch === ")" || !(cur.lenient || SCRIPT_TOKEN.test(ch))) return false
  cur.pos++
  return true
}

/** nimma's JSScript: script elements up to the `)` that closes the filter. */
const skipScript = (cur: Cursor, start: number): void => {
  for (;;) {
    const save = cur.pos
    if (!skipScriptElement(cur, start)) {
      cur.pos = save
      return
    }
  }
}

const readFilter = (cur: Cursor): NodeShape | undefined => {
  if (!take(cur, "?(")) return undefined
  const start = cur.pos
  skipScript(cur, start)
  const source = cur.src.slice(start, cur.pos)
  if (source === "" || !take(cur, ")]")) return undefined
  return { type: "filter", source }
}

/** `[start:end:step]` as nimma reads it: missing values default to 0, Infinity and 1. */
const readSlice = (cur: Cursor): NodeShape | undefined => {
  const text = match(cur, /^(?:-?[0-9]+:(?:-?[0-9]+)?|:(?:-?[0-9]+)?|-?[0-9]+)(?::-?[0-9]+)?/)
  if (text === undefined || !take(cur, "]")) return undefined
  const values: [number, number, number] = [0, Number.POSITIVE_INFINITY, 1]
  text.split(":").forEach((part, i) => {
    if (part !== "") values[i] = Number(part)
  })
  return { type: "slice", values }
}

/** `[(@.length-1)]`, the only script expression nimma supports: a slice from the end. */
const readLengthScript = (cur: Cursor): NodeShape | undefined => {
  if (!take(cur, "(@.length")) return undefined
  const count = match(cur, /^[ \t]*-[ \t]*[0-9]+/)
  if (count === undefined || !take(cur, ")]")) return undefined
  return { type: "slice", values: [-Number(count.replace(/[^0-9]/g, "")), Number.POSITIVE_INFINITY, 1] }
}

const readUnion = (cur: Cursor): NodeShape | undefined => {
  const values: Segment[] = []
  for (;;) {
    const value = readMemberIdentifier(cur)
    if (value === undefined) break
    if (!values.includes(value)) values.push(value)
    take(cur, ",")
  }
  return take(cur, "]") ? { type: "union", values } : undefined
}

const readBracketMember = (cur: Cursor): NodeShape | undefined => {
  const value = readMemberIdentifier(cur)
  return value !== undefined && take(cur, "]") ? { type: "member", value } : undefined
}

const readShorthand = (cur: Cursor): NodeShape | undefined => {
  const text = match(cur, /^@@?[a-z]+\(\)/)
  return text === undefined ? undefined : { type: "filter", source: text }
}

const readName = (cur: Cursor): NodeShape | undefined => {
  const name = match(cur, cur.lenient ? LENIENT_NAME : STRICT_NAME)
  return name === undefined ? undefined : { type: "member", value: name }
}

const BRACKETED: readonly ((cur: Cursor) => NodeShape | undefined)[] = [
  readBracketMember,
  (cur) => (take(cur, "*]") ? { type: "wildcard" } : undefined),
  readLengthScript,
  readFilter,
  readUnion,
  readSlice,
]

/** nimma's Node rule: the alternatives in grammar order, each from the same position. */
const readNode = (cur: Cursor): NodeShape | undefined => {
  const start = cur.pos
  const name = readName(cur)
  if (name !== undefined) return name
  if (take(cur, "*")) return { type: "wildcard" }
  if (peek(cur) === "[") {
    for (const alternative of BRACKETED) {
      cur.pos = start + 1
      const node = alternative(cur)
      if (node !== undefined) return node
    }
    cur.pos = start
  }
  return readShorthand(cur)
}

/** nimma's Descendant rule: `..`, `.` before `[` (deep as well), `.`, or nothing before `[` and `@`. */
const readDescendant = (cur: Cursor): boolean | undefined => {
  if (take(cur, "..")) return true
  if (peek(cur) === "." && peek(cur, 1) === "[") {
    cur.pos++
    return true
  }
  if (take(cur, ".")) return false
  return peek(cur) === "[" || peek(cur) === "@" ? false : undefined
}

const withDeep = (shape: NodeShape, deep: boolean): RawNode => ({ ...shape, deep })

const readNodes = (cur: Cursor): RawNode[] => {
  const nodes: RawNode[] = []
  for (;;) {
    const save = cur.pos
    const deep = readDescendant(cur)
    const shape = deep === undefined ? undefined : readNode(cur)
    if (deep === undefined || shape === undefined) {
      cur.pos = save
      return nodes
    }
    nodes.push(withDeep(shape, deep))
  }
}

const readModifiers = (cur: Cursor): Modifier[] => {
  const modifiers: Modifier[] = []
  for (let ch = peek(cur); ch === "~" || ch === "^"; ch = peek(cur)) {
    modifiers.push(ch)
    cur.pos++
  }
  return modifiers
}

/** Parses an expression; `lenient` accepts what only jsonpath-plus understands. Throws `JsonPathSyntaxError`. */
export const parseJsonPath = (src: string, lenient: boolean): RawPath => {
  if (!src.startsWith("$")) throw new JsonPathSyntaxError(`Invalid JSONPath "${src}": it must start with $`)
  const cur: Cursor = { src, lenient, pos: 1 }
  const allParents = /^\$\.{2}[~^]*$/.test(src)
  if (allParents) cur.pos = 3
  const nodes = allParents ? [] : readNodes(cur)
  const modifiers = readModifiers(cur)
  if (cur.pos < src.length)
    throw new JsonPathSyntaxError(`Invalid JSONPath "${src}": unexpected "${peek(cur)}" at position ${cur.pos}`)
  return { nodes, modifiers, allParents }
}
