// Path-tree positions of the compiled program (design chapter 16 §16.5.1): a position is a node of one rule's path tree,
// or a `"/**"` subtree carried to every descendant. Child resolution within one tree follows json-crawl: the exact key,
// else the longest prefix key (string keys only), else `"/*"`; every rule's positions are merged into one list.

import type { PathTree } from "@aspec/lint-core"
import type { RuleRt } from "./rules.ts"

/** A position of a rule's path tree. */
export interface Position {
  readonly tree: PathTree
  /** A `"/**"` subtree: active at every descendant. */
  readonly deep: boolean
  readonly rule: RuleRt
  /** `follow: "resolved"`: the position continues into the target of a `$ref` instead of seeing the `$ref` object. */
  readonly follow: boolean
}

export const NO_POSITIONS: readonly Position[] = []

const ids = new WeakMap<PathTree, number>()
let nextId = 1

const treeId = (tree: PathTree): number => {
  let id = ids.get(tree)
  if (id === undefined) ids.set(tree, (id = nextId++))
  return id
}

/** An identity of a position set (the order of positions does not matter). */
export const positionsKey = (positions: readonly Position[]): string =>
  positions
    .map((p) => `${p.rule.index}${p.deep ? "d" : ":"}${p.follow ? "f" : ""}${treeId(p.tree)}`)
    .sort()
    .join(",")

const prefixCache = new WeakMap<object, readonly string[]>()

/** The prefixes of a rule set's prefix keys (`/<prefix>*`, not `/*` or `/**`), longest first. */
export const prefixKeys = (rules: object): readonly string[] => {
  let list = prefixCache.get(rules)
  if (list === undefined) {
    list = Object.keys(rules)
      .filter((key) => key.length > 2 && key.startsWith("/") && key.endsWith("*") && key !== "/**")
      .map((key) => key.slice(1, -1))
      .sort((a, b) => b.length - a.length)
    prefixCache.set(rules, list)
  }
  return list
}

/** The subtree of a path tree at `/<name>`. */
const at = (tree: PathTree, name: string): PathTree | undefined => tree[`/${name}`]

/** json-crawl's child of one rule set: the exact key, else the longest prefix (string keys), else `/*`. */
export const pathChild = (tree: PathTree, key: string | number): PathTree | undefined => {
  if (Object.hasOwn(tree, `/${key}`)) return at(tree, String(key))
  if (typeof key === "string")
    for (const prefix of prefixKeys(tree)) if (key.startsWith(prefix)) return at(tree, `${prefix}*`)
  return at(tree, "*")
}

/** The positions of child `key` below a position set: carried deep positions, matched children, `/**` subtrees. */
export const childPositions = (positions: readonly Position[], key: string | number): Position[] | undefined => {
  let out: Position[] | undefined
  for (const p of positions) {
    if (p.deep) (out ??= []).push(p)
    const child = pathChild(p.tree, key)
    if (child !== undefined) (out ??= []).push({ tree: child, deep: false, rule: p.rule, follow: p.follow })
    const deep = at(p.tree, "**")
    if (deep !== undefined) (out ??= []).push({ tree: deep, deep: true, rule: p.rule, follow: p.follow })
  }
  return out
}

/** The exact keys and prefixes a rule set names (all other keys resolve alike). */
export const namedKeys = (rules: object, keys: Set<string>, prefixes: Set<string>): boolean => {
  let indexes = false
  for (const key of Object.keys(rules)) {
    if (!key.startsWith("/") || key === "/*" || key === "/**") continue
    if (key.length > 2 && key.endsWith("*")) prefixes.add(key.slice(1, -1))
    else {
      keys.add(key.slice(1))
      if (/^\/\d+$/.test(key)) indexes = true
    }
  }
  return indexes
}

const asWritten = new WeakMap<Position, Position>()

/** A `follow` position as a written one (below a `$ref` the dereference keeps as written); others unchanged. */
export const writtenPosition = (p: Position): Position => {
  if (!p.follow) return p
  let written = asWritten.get(p)
  if (written === undefined) asWritten.set(p, (written = { tree: p.tree, deep: p.deep, rule: p.rule, follow: false }))
  return written
}
