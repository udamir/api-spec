// What a kind tree can make the walk do (design chapter 16 §16.5.2), decided once per tree or program: whether any of
// its positions follows `$ref`s (a walk of a tree that follows none, ProtoAPI and GraphAPI, without followed positions
// reaches every object once, at its one path, so it needs no memo per (value, kind, scope)); where no kind node can be
// (the walk does not descend there); and, for a program, the positions below which none of its targets can be.

import type { TreeNode, EngineTree } from "@api-spec/lint-kinds"

/** The positions of a position's members: its path keys (`"/x-*": undefined` names no position). */
export const memberPositions = (node: TreeNode): TreeNode[] => {
  const members: TreeNode[] = []
  for (const key of Object.keys(node)) {
    if (!key.startsWith("/")) continue
    const child = node[`/${key.slice(1)}`]
    if (child !== undefined) members.push(child)
  }
  return members
}

/** The positions a walk can reach from a position: its members, its array variant and its base. */
export const positionsBelow = (node: TreeNode): TreeNode[] => {
  const below = memberPositions(node)
  if (node.onArray !== undefined) below.push(node.onArray)
  if (node.base !== undefined) below.push(node.base)
  return below
}

/** True when a walk at the position may follow a `$ref`: a kind node that dereferences, or a value-picked position. */
const mayFollow = (node: TreeNode): boolean =>
  node.select !== undefined || ((node.kind ?? "") !== "" && (node.deref !== false || node.refSiblings === true))

const follows = new WeakMap<EngineTree, boolean>()

/**
 * True when some position of the tree follows `$ref`s (a kind node without `deref: false`, a schema `$ref` applicator)
 * or picks its position by value (`select`, whose positions are not known before the walk). Once per tree.
 */
export const followsReferences = (tree: EngineTree): boolean => {
  let known = follows.get(tree)
  if (known === undefined) follows.set(tree, (known = anyFollows(tree.root)))
  return known
}

const anyFollows = (root: TreeNode): boolean => {
  const seen = new Set<TreeNode>()
  const stack = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if (mayFollow(node)) return true
    stack.push(...positionsBelow(node))
  }
  return false
}

const inertCache = new WeakMap<TreeNode, boolean>()

/**
 * True when no kind node can be at or below the position: structural positions only, none picked by value. A walk
 * without path positions has nothing to do there (no visitor, no `$ref` it follows), so it does not descend.
 */
export const inert = (node: TreeNode): boolean => {
  let known = inertCache.get(node)
  if (known === undefined) inertCache.set(node, (known = !anyKind(node)))
  return known
}

const anyKind = (root: TreeNode): boolean => {
  const seen = new Set<TreeNode>()
  const stack = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if ((node.kind ?? "") !== "" || node.select !== undefined) return true
    stack.push(...positionsBelow(node))
  }
  return false
}

/** The kinds a program visits: those it targets by kind or by a label they can carry (the tree's kind list). */
const liveKinds = (tree: EngineTree, targets: ReadonlySet<string>): ReadonlySet<string> => {
  const live = new Set<string>()
  for (const [kind, labels] of tree.kinds)
    if (targets.has(kind) || labels.some((label) => targets.has(label))) live.add(kind)
  return live
}

/** A walk at the position can visit a live kind: its own, or the reference kind at a `$ref` it holds. */
const visitsLive = (node: TreeNode, live: ReadonlySet<string>, refKind: string): boolean => {
  const kind = node.kind ?? ""
  return kind !== "" && (live.has(kind) || (node.deref !== false && live.has(refKind)))
}

/** A position of a tree and the positions it is reached from. */
interface Vertex {
  readonly node: TreeNode
  readonly from: Vertex[]
}

/** Every position of a tree (picks of `select` aside), each with the positions it is reached from. */
const positionGraph = (root: TreeNode): readonly Vertex[] => {
  const first: Vertex = { node: root, from: [] }
  const vertices = new Map<TreeNode, Vertex>([[root, first]])
  const stack = [first]
  for (let at = stack.pop(); at !== undefined; at = stack.pop())
    for (const below of positionsBelow(at.node)) {
      const known = vertices.get(below)
      if (known !== undefined) known.from.push(at)
      else {
        const vertex: Vertex = { node: below, from: [at] }
        vertices.set(below, vertex)
        stack.push(vertex)
      }
    }
  return [...vertices.values()]
}

/**
 * The positions of a tree a program's walk can skip (probe walks): no kind node at or below them is of a kind the
 * program visits. Visits are decided per kind (by the tree's kind list, which also has the kinds `select` can pick),
 * so a skipped node's memo entry is of a kind no visit asks for; the one entry that can still matter, a `$ref` site's,
 * blocks a second visit of the same `$ref` object in the same scope, which needs a target of another kind written in
 * a skipped part of the tree before the site that reaches it. A value-picked position is never skipped (its picks are
 * not known before the walk).
 */
export const deadPositions = (tree: EngineTree, targets: ReadonlySet<string>): ReadonlySet<TreeNode> => {
  const live = liveKinds(tree, targets)
  const refKind = `${tree.prefix}:Reference`
  const graph = positionGraph(tree.root)
  const needed = new Set<Vertex>()
  for (const vertex of graph)
    if (vertex.node.select !== undefined || visitsLive(vertex.node, live, refKind)) needed.add(vertex)
  const stack = [...needed]
  for (let vertex = stack.pop(); vertex !== undefined; vertex = stack.pop())
    for (const above of vertex.from) {
      if (needed.has(above)) continue
      needed.add(above)
      stack.push(above)
    }
  return new Set(graph.filter((vertex) => !needed.has(vertex)).map((vertex) => vertex.node))
}
