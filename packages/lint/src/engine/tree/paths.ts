// Path-tree positions of the compiled program (design chapter 16 §16.5.1): a position is a node of one rule's path tree,
// or a `"/**"` subtree carried to every descendant. Child resolution within one tree follows json-crawl: the exact key,
// else the longest prefix key (string keys only), else `"/*"`; every rule's positions are merged into one list. Keys
// are escaped (§16.4.1): `"/~1pets"` is the key `/pets`, `"/a~2"` the key `a*` (`escapePathKey`); a key ending in an
// unescaped `*` is a prefix.

import { unescapePathKey, type PathTree } from "../../core/index.ts"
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

/**
 * The order of a state's path visitors: by rule, then by path-tree node (first compiled first). Every state of a set
 * of positions calls them in the same order, whatever order its positions came in, so the calls of a part of a state
 * (its `follow` part) are in the order a state of that part has.
 */
export const positionOrder = (a: Position, b: Position): number =>
  a.rule.index - b.rule.index || treeId(a.tree) - treeId(b.tree)

/** An identity of a position set (the order of positions does not matter). */
export const positionsKey = (positions: readonly Position[]): string =>
  positions
    .map((p) => `${p.rule.index}${p.deep ? "d" : ":"}${p.follow ? "f" : ""}${treeId(p.tree)}`)
    .sort()
    .join(",")

/** The names a path tree gives children by: exact keys and prefixes (longest first), escapes undone, once per tree. */
interface Names<C = PathTree> {
  readonly exact: ReadonlyMap<string, C | undefined>
  readonly prefixes: readonly (readonly [string, C | undefined])[]
  /** An exact key is an array index. */
  readonly indexes: boolean
}

const pathNames = new WeakMap<object, Names>()
const kindNames = new WeakMap<object, Names<unknown>>()

const isChildKey = (key: string): key is `/${string}` => key.startsWith("/")

const isPrefixKey = (key: string): boolean => key.length > 2 && key.endsWith("*") && key !== "/**"

const asWrittenName = (segment: string): string => segment

/**
 * The names of a tree's keys (`/<name>`, `/<prefix>*`; not `/*` or `/**`), read by `name` (path trees: escapes undone;
 * kind trees, which are internal: as written), once per tree.
 */
const namesOf = <C>(
  tree: Readonly<Record<`/${string}`, C | undefined>>,
  cache: WeakMap<object, Names<C>>,
  name: (segment: string) => string,
): Names<C> => {
  const known = cache.get(tree)
  if (known !== undefined) return known
  const exact = new Map<string, C | undefined>()
  const prefixes: [string, C | undefined][] = []
  let indexes = false
  for (const key of Object.keys(tree)) {
    if (!isChildKey(key) || key === "/*" || key === "/**") continue
    const child = tree[key]
    if (isPrefixKey(key)) prefixes.push([name(key.slice(1, -1)), child])
    else {
      exact.set(name(key.slice(1)), child)
      if (/^\/\d+$/.test(key)) indexes = true
    }
  }
  prefixes.sort((left, right) => right[0].length - left[0].length)
  const names: Names<C> = { exact, prefixes, indexes }
  cache.set(tree, names)
  return names
}

/** The subtree of a path tree at `/<name>`. */
const at = (tree: PathTree, name: string): PathTree | undefined => tree[`/${name}`]

/** json-crawl's child of one rule set: the exact key, else the longest prefix (string keys), else `/*`. */
export const pathChild = (tree: PathTree, key: string | number): PathTree | undefined => {
  const { exact, prefixes } = namesOf(tree, pathNames, unescapePathKey)
  const name = String(key)
  if (exact.has(name)) return exact.get(name)
  if (typeof key === "string") for (const [prefix, child] of prefixes) if (key.startsWith(prefix)) return child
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

const addNames = (names: Names<unknown>, keys: Set<string>, prefixes: Set<string>): boolean => {
  for (const name of names.exact.keys()) keys.add(name)
  for (const [prefix] of names.prefixes) prefixes.add(prefix)
  return names.indexes
}

/** The exact keys and prefixes a path tree names, escapes undone (all other keys resolve alike); true for an index. */
export const namedPathKeys = (tree: PathTree, keys: Set<string>, prefixes: Set<string>): boolean =>
  addNames(namesOf(tree, pathNames, unescapePathKey), keys, prefixes)

/** The exact keys and prefixes a kind-tree node names, as written (kind trees are internal, never escaped). */
export const namedKeys = (
  node: Readonly<Record<`/${string}`, unknown>>,
  keys: Set<string>,
  prefixes: Set<string>,
): boolean => addNames(namesOf(node, kindNames, asWrittenName), keys, prefixes)

const asWritten = new WeakMap<Position, Position>()

/** A `follow` position as a written one (below a `$ref` the dereference keeps as written); others unchanged. */
export const writtenPosition = (p: Position): Position => {
  if (!p.follow) return p
  let written = asWritten.get(p)
  if (written === undefined) asWritten.set(p, (written = { tree: p.tree, deep: p.deep, rule: p.rule, follow: false }))
  return written
}
