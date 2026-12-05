// Objects reachable more than once in a tree: the shared subtrees of a dereferenced document (and YAML aliases),
// below which `given` matches are replayed instead of walked again (design P2, O4).

import { isObjectLike } from "@aspec/lint-core"
import { syncCrawl, type CrawlContext } from "json-crawl"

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
