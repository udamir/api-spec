// Objects reachable more than once in a tree: the shared subtrees of a dereferenced document (and YAML aliases),
// below which `given` matches are replayed instead of walked again (design P2, O4).

import { getProp, isObjectLike } from "@aspec/lint-core"

/** The objects of `tree` that are reached by more than one path. */
export const sharedNodes = (tree: unknown): WeakSet<object> => {
  const seen = new WeakSet<object>()
  const shared = new WeakSet<object>()
  const stack: unknown[] = [tree]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!isObjectLike(node)) continue
    if (seen.has(node)) {
      shared.add(node)
      continue
    }
    seen.add(node)
    for (const key of Object.keys(node)) stack.push(getProp(node, key))
  }
  return shared
}
