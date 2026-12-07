// Objects reachable more than once in a tree: the shared subtrees of a dereferenced document (and YAML aliases),
// below which `given` matches are replayed instead of walked again (design P2, O4).

import { getProp, isObjectLike } from "@api-spec/lint-core"
import { syncCrawl, type CrawlContext } from "json-crawl"
import { localTokens } from "./tree/followed.ts"

const DONE = { done: true }

/** The objects of `tree` that are reached by more than one path. */
export const sharedNodes = (tree: unknown): WeakSet<object> => {
  const seen = new WeakSet<object>()
  const shared = new WeakSet<object>()
  // json-crawl with one reused context (D-12): a node met before is shared and not entered again
  syncCrawl(
    tree,
    (ctx: CrawlContext<{}>) => {
      const node = ctx.value
      if (!isObjectLike(node)) return undefined
      if (seen.has(node)) {
        shared.add(node)
        return DONE
      }
      seen.add(node)
      return undefined
    },
    { reuseContext: true },
  )
  return shared
}

/**
 * The objects a dereferenced tree holds in place of `$ref`s: each local target where the tree has it. These are the
 * objects it reaches more than once (the dereference shares one output per target), found from the bundle's `$ref`
 * sites without a walk of the tree. A target the tree holds elsewhere, or a YAML alias, is not listed: it is walked
 * again instead of replayed (the same matches); an object listed that is reached once is recorded and never replayed.
 */
export const targetNodes = (tree: unknown, sites: Iterable<{ readonly ref: string }>): WeakSet<object> => {
  const shared = new WeakSet<object>()
  for (const { ref } of sites) {
    let value = tree
    for (const token of localTokens(ref) ?? []) value = getProp(value, token)
    if (isObjectLike(value)) shared.add(value)
  }
  return shared
}
