// The path trees of the TypeScript `convert --emit ts` writes, as source text: each certified `given` of a Spectral rule
// becomes the nested json-crawl keys of `@api-spec/lint-query`'s `pathTreeOf` (a deep step `..x` is `"/x"` and `"/**":
// { "/x" }`), and the trees of a rule's `given`s are merged into one that runs every position of each, as the
// declarative patterns merge (`mergeTrees`): json-crawl resolves one child per key, so a key's child is merged with the
// children of every wildcard that also reaches it.

import { escapePathKey, type Segment } from "@api-spec/lint-core"
import type { Certified, Step } from "@api-spec/lint-query"

/** A position: the visitor groups that run there (source expressions), and its children by key. */
export interface SourceTree {
  readonly visits: readonly Visits[]
  readonly children: ReadonlyMap<string, SourceTree>
}

/** A group of visitors: one visitor's identifier, or an array of visitors (`many`). */
export interface Visits {
  readonly id: string
  readonly many: boolean
}

const keyOf = (name: Segment): string => `/${escapePathKey(String(name))}`

/** The keys of a step: its names, else `/*` (a wildcard; certified steps are members, unions and wildcards). */
const keysOf = (step: Step): readonly string[] =>
  step.kind === "member" ? [keyOf(step.name)] : step.kind === "union" ? step.names.map(keyOf) : ["/*"]

const level = (step: Step, below: SourceTree): SourceTree => {
  const children = new Map(keysOf(step).map((key) => [key, below]))
  if (step.deep) children.set("/**", { visits: [], children: new Map(children) })
  return { visits: [], children }
}

/** The tree of one certified expression with `visits` at the matched node. */
export const givenTree = (certified: Certified, visits: Visits): SourceTree => {
  let tree: SourceTree = { visits: [visits], children: new Map() }
  for (const step of certified.steps.toReversed()) tree = level(step, tree)
  return tree
}

/**
 * The child a tree gives a key of the merged tree: its own, else its `/*` (the keys of certified expressions are names,
 * never prefixes; `/**` is additive).
 */
const resolveIn = (tree: SourceTree, key: string): SourceTree | undefined =>
  tree.children.get(key) ?? (key === "/**" ? undefined : tree.children.get("/*"))

/** Trees merged into one that runs every position of each. */
export const mergeSourceTrees = (trees: readonly SourceTree[]): SourceTree => {
  const visits = trees.flatMap((tree) => tree.visits)
  const keys = [...new Set(trees.flatMap((tree) => [...tree.children.keys()]))]
  const children = new Map(
    keys.map((key) => [key, mergeSourceTrees(trees.flatMap((tree) => resolveIn(tree, key) ?? []))] as const),
  )
  return { visits, children }
}

/** A visitor that calls each visitor of a list. */
const loop = (list: string): string => `(node, ctx) => {\n  for (const visit of ${list}) visit(node, ctx)\n}`

/** The `visit` of a position: the one visitor, or a visitor that calls each. */
const visitText = (visits: readonly Visits[]): string | undefined => {
  const [first] = visits
  if (first === undefined) return undefined
  if (visits.length === 1) return first.many ? loop(first.id) : first.id
  return loop(`[${visits.map((group) => (group.many ? `...${group.id}` : group.id)).join(", ")}]`)
}

const indented = (text: string, indent: string): string => text.replaceAll("\n", `\n${indent}`)

/** Wider positions are written over several lines. */
const WIDTH = 100

/** A tree as an object literal (`indent`: the indentation of the line it starts on). */
export const treeText = (tree: SourceTree, indent = ""): string => {
  const inner = `${indent}  `
  const visit = visitText(tree.visits)
  const members = [
    ...(visit === undefined ? [] : [`visit: ${indented(visit, inner)}`]),
    ...[...tree.children].map(([key, child]) => `${JSON.stringify(key)}: ${treeText(child, inner)}`),
  ]
  if (members.length === 0) return "{}"
  const flat = `{ ${members.join(", ")} }`
  if (flat.length + indent.length <= WIDTH && !flat.includes("\n")) return flat
  return `{\n${members.map((member) => `${inner}${member},`).join("\n")}\n${indent}}`
}
