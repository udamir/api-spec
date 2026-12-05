// Compact path patterns of declarative rules (design chapter 16 §16.4.6): a JSON pointer whose segments may be `*` (any
// key or index), `**` (any number of segments, none included), `prefix*` (a string key with that prefix) or `{a,b,c}`
// (one of several names or prefixes, when the whole segment is braced): `/paths/*/{get,put,post}/responses`. Names are
// escaped as path-tree keys are (§16.4.1): `~0` is `~`, `~1` is `/`, `~2` is a literal `*`; braces inside a name are
// literal (`/paths/~1pets~1{id}`). Patterns expand to path trees with escaped keys (`paths` positions) and match plain
// data (`definedAt`, `count`).

import {
  escapePathKey,
  isObjectLike,
  unescapePathKey,
  type JsonPath,
  type PathTree,
  type Segment,
} from "@aspec/lint-core"
import { AssertionDefinitionError } from "./types.ts"

/** One alternative of a segment: a name, or a prefix of string keys. */
export interface Alternative {
  readonly name: string
  readonly prefix: boolean
}

/** A segment of a pattern. */
export type PatternSegment =
  | { readonly kind: "any" }
  | { readonly kind: "deep" }
  | { readonly kind: "names"; readonly names: readonly Alternative[] }

export type Pattern = readonly PatternSegment[]

const ANY: PatternSegment = { kind: "any" }
const DEEP: PatternSegment = { kind: "deep" }

const alternative = (text: string): Alternative => {
  const prefix = text.endsWith("*")
  const body = prefix ? text.slice(0, -1) : text
  if (body.includes("*")) throw new Error(`"*" is allowed only at the end of a name (a literal "*" is "~2")`)
  return { name: unescapePathKey(body), prefix }
}

const segmentOf = (token: string): PatternSegment => {
  if (token === "*") return ANY
  if (token === "**") return DEEP
  const braced = token.length > 1 && token.startsWith("{") && token.endsWith("}")
  const names = (braced ? token.slice(1, -1).split(",") : [token]).map(alternative)
  return { kind: "names", names }
}

/**
 * Parses a pattern (`/a/*`, or `a/*` relative). Throws `AssertionDefinitionError` at `path` for an invalid one.
 * `""` and `"/"` are the empty pattern (the position itself).
 */
export const parsePattern = (text: string, path: readonly (string | number)[] = []): Pattern => {
  const body = text.startsWith("/") ? text.slice(1) : text
  if (body === "") return []
  try {
    return body.split("/").map(segmentOf)
  } catch (error) {
    /* v8 ignore next -- segmentOf throws Error only */
    const reason = error instanceof Error ? error.message : String(error)
    throw new AssertionDefinitionError(`invalid path pattern ${JSON.stringify(text)}: ${reason}`, path)
  }
}

const matchesName = (alternatives: readonly Alternative[], key: Segment): boolean =>
  alternatives.some((alt) =>
    alt.prefix ? typeof key === "string" && key.startsWith(alt.name) : String(key) === alt.name,
  )

const entriesOf = (value: unknown): (readonly [Segment, unknown])[] => {
  if (Array.isArray(value)) return value.map((item: unknown, index) => [index, item] as const)
  return isObjectLike(value) ? Object.entries(value) : []
}

/** A place a pattern matches: its path (below the value the pattern was matched on) and its value. */
export interface Match {
  readonly path: JsonPath
  readonly value: unknown
}

const collect = (value: unknown, pattern: Pattern, path: JsonPath, out: Match[]): void => {
  const [segment, ...rest] = pattern
  if (segment === undefined) {
    out.push({ path, value })
    return
  }
  if (segment.kind === "deep") {
    collect(value, rest, path, out)
    for (const [key, child] of entriesOf(value)) collect(child, pattern, [...path, key], out)
    return
  }
  for (const [key, child] of entriesOf(value))
    if (segment.kind === "any" || matchesName(segment.names, key)) collect(child, rest, [...path, key], out)
}

/** Every place of `value` the pattern matches, in document order (`**` matches each place once). */
export const matchPattern = (value: unknown, pattern: Pattern): readonly Match[] => {
  const out: Match[] = []
  const seen = new Set<string>()
  collect(value, pattern, [], out)
  return out.filter((match) => {
    const key = JSON.stringify(match.path)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

type ChildKey = `/${string}`
type MutableTree = { -readonly [K in keyof PathTree]: PathTree[K] }

const keysOf = (segment: PatternSegment): readonly ChildKey[] => {
  if (segment.kind === "any") return ["/*"]
  /* v8 ignore next -- deep segments are expanded by `patternTree` */
  if (segment.kind === "deep") return ["/**"]
  // path-tree keys are escaped (`a/b` is the key `/a~1b`)
  return segment.names.map((alt): ChildKey => `/${escapePathKey(alt.name)}${alt.prefix ? "*" : ""}`)
}

/**
 * The path tree of a pattern with `leaf` at the matched position. `**` (zero or more segments) is the rest of the
 * pattern here and under `"/**"` (json-crawl's `/**` applies below the position).
 */
export const patternTree = (pattern: Pattern, leaf: PathTree): PathTree => {
  const [segment, ...rest] = pattern
  if (segment === undefined) return leaf
  const below = patternTree(rest, leaf)
  if (segment.kind === "deep") return mergeTrees([below, { "/**": below }])
  const tree: MutableTree = {}
  for (const key of keysOf(segment)) tree[key] = below
  return mergeTrees([tree])
}

const isChildKey = (key: string): key is ChildKey => key.startsWith("/")

const isPrefixKey = (key: string): boolean => key.length > 2 && key.endsWith("*") && key !== "/**"

/**
 * The child a tree gives the keys that reach `key` in a merged tree (json-crawl picks one child per tree: the exact
 * key, else the longest prefix, else `/*`; `/**` is additive). A key that reaches an exact or prefix key of the merged
 * tree reaches the same child of `tree`: its own key, else its longest prefix covering it, else its `/*`.
 */
const resolve = (tree: PathTree, key: ChildKey): PathTree | undefined => {
  if (key === "/**" || key === "/*" || Object.hasOwn(tree, key)) return tree[key]
  const name = isPrefixKey(key) ? key.slice(1, -1) : key.slice(1)
  const covering = Object.keys(tree).filter(
    (other): other is ChildKey => isChildKey(other) && isPrefixKey(other) && name.startsWith(other.slice(1, -1)),
  )
  const best = covering.reduce<ChildKey | undefined>(longer, undefined)
  return tree[best ?? "/*"]
}

const longer = (best: ChildKey | undefined, key: ChildKey): ChildKey =>
  best === undefined || key.length > best.length ? key : best

const visitsOf = (trees: readonly PathTree[]): PathTree["visit"] => {
  const visits = trees.flatMap((tree) => (tree.visit === undefined ? [] : [tree.visit]))
  if (visits.length <= 1) return visits[0]
  return (node, ctx) => {
    for (const visit of visits) visit(node, ctx)
  }
}

/**
 * Path trees merged into one that runs every position of each (json-crawl resolves one child per tree, so a key's
 * child is merged with the children of every wildcard and prefix key that also reaches it). Positions carry only
 * `visit` (filters run inside the visitors of declarative rules).
 */
export const mergeTrees = (trees: readonly PathTree[]): PathTree => {
  const merged: MutableTree = {}
  const visit = visitsOf(trees)
  if (visit !== undefined) merged.visit = visit
  const keys = [...new Set(trees.flatMap((tree) => Object.keys(tree).filter(isChildKey)))]
  for (const key of keys) merged[key] = mergeTrees(trees.flatMap((tree) => resolve(tree, key) ?? []))
  return merged
}
