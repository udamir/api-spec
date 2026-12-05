// What a kind tree can make the walk do (design chapter 16 §16.5.2), decided once per tree: whether any of its
// positions follows `$ref`s (a walk of a tree that follows none, ProtoAPI and GraphAPI, without followed positions
// reaches every object once, at its one path, so it needs no memo per (value, kind, scope)), and where no kind node can
// be (the walk does not descend there).

import type { KindNode, KindTree } from "@aspec/lint-kinds"

/** The positions of a position's members: its path keys (`"/x-*": undefined` names no position). */
export const memberPositions = (node: KindNode): KindNode[] => {
  const members: KindNode[] = []
  for (const key of Object.keys(node)) {
    if (!key.startsWith("/")) continue
    const child = node[`/${key.slice(1)}`]
    if (child !== undefined) members.push(child)
  }
  return members
}

/** The positions a walk can reach from a position: its members, its array variant and its base. */
export const positionsBelow = (node: KindNode): KindNode[] => {
  const below = memberPositions(node)
  if (node.onArray !== undefined) below.push(node.onArray)
  if (node.base !== undefined) below.push(node.base)
  return below
}

/** True when a walk at the position may follow a `$ref`: a kind node that dereferences, or a value-picked position. */
const mayFollow = (node: KindNode): boolean =>
  node.select !== undefined || ((node.kind ?? "") !== "" && (node.deref !== false || node.refSiblings === true))

const follows = new WeakMap<KindTree, boolean>()

/**
 * True when some position of the tree follows `$ref`s (a kind node without `deref: false`, a schema `$ref` applicator)
 * or picks its position by value (`select`, whose positions are not known before the walk). Once per tree.
 */
export const followsReferences = (tree: KindTree): boolean => {
  let known = follows.get(tree)
  if (known === undefined) follows.set(tree, (known = anyFollows(tree.root)))
  return known
}

const anyFollows = (root: KindNode): boolean => {
  const seen = new Set<KindNode>()
  const stack = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if (mayFollow(node)) return true
    stack.push(...positionsBelow(node))
  }
  return false
}

const inertCache = new WeakMap<KindNode, boolean>()

/**
 * True when no kind node can be at or below the position: structural positions only, none picked by value. A walk
 * without path positions has nothing to do there (no visitor, no `$ref` it follows), so it does not descend.
 */
export const inert = (node: KindNode): boolean => {
  let known = inertCache.get(node)
  if (known === undefined) inertCache.set(node, (known = !anyKind(node)))
  return known
}

const anyKind = (root: KindNode): boolean => {
  const seen = new Set<KindNode>()
  const stack = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (seen.has(node)) continue
    seen.add(node)
    if ((node.kind ?? "") !== "" || node.select !== undefined) return true
    stack.push(...positionsBelow(node))
  }
  return false
}
