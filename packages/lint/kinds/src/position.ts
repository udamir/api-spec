// Reading a kind tree: the position of a child (exact-wins: the exact key, else the longest prefix key, string keys
// only, else `"/*"`; an array item is `"/*"`), the position a value settles on (`select`, then `onArray`), and the
// position of a written path (`positionAt`, the model's `positionalRule`).

import { hasOwn, isObjectLike } from "./json.ts"
import type { TreeNode, EngineTree } from "./internal-types.ts"

const prefixCache = new WeakMap<TreeNode, readonly string[]>()

/** The prefix keys of a position (`/<prefix>*` without `/*` and `/**`), longest first, as the prefixes. */
export const prefixesOf = (node: TreeNode): readonly string[] => {
  let list = prefixCache.get(node)
  if (list === undefined) {
    list = Object.keys(node)
      .filter((key) => key.length > 2 && key.startsWith("/") && key.endsWith("*") && key !== "/**")
      .map((key) => key.slice(1, -1))
      .sort((a, b) => b.length - a.length)
    prefixCache.set(node, list)
  }
  return list
}

/** The member `/<name>` of a position (a child position, or undefined). */
export const member = (node: TreeNode, name: string): TreeNode | undefined => node[`/${name}`]

/** True when the position names `/<name>` itself (an own member, possibly `undefined`). */
const names = (node: TreeNode, name: string): boolean => hasOwn(node, `/${name}`)

/** The position of child `key`, or undefined when the child is no position. */
export const childPosition = (node: TreeNode, key: string | number): TreeNode | undefined => {
  if (typeof key === "number") return member(node, "*")
  if (names(node, key)) return member(node, key)
  for (const prefix of prefixesOf(node)) if (key.startsWith(prefix)) return member(node, `${prefix}*`)
  return member(node, "*")
}

/** The position a value settles on: the one `select` picks, then its array variant for an array. */
export const settlePosition = (node: TreeNode, value: unknown, container: unknown): TreeNode | undefined => {
  const picked = node.select === undefined ? node : node.select(value, container)
  if (picked?.onArray !== undefined && Array.isArray(value)) return picked.onArray
  return picked
}

const valueAt = (value: unknown, segment: string | number): unknown =>
  isObjectLike(value) && hasOwn(value, segment) ? Reflect.get(value, segment) : undefined

/** The position of the value written at `path` in `root`, settled on that value; undefined outside the tree. */
export const positionAt = (
  tree: EngineTree,
  root: unknown,
  path: readonly (string | number)[],
): TreeNode | undefined => {
  let node: TreeNode | undefined = tree.root
  let value = root
  let container: unknown = undefined
  for (const segment of path) {
    const settled: TreeNode | undefined = node === undefined ? undefined : settlePosition(node, value, container)
    node = settled === undefined ? undefined : childPosition(settled, String(segment))
    container = value
    value = valueAt(value, segment)
  }
  return node === undefined ? undefined : settlePosition(node, value, container)
}
