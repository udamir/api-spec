// The oracle of the `check-followed` and `check-resolved-values` gates: the bundle dereferenced by api-ref-bundler as
// one document (the options the bundle is built with: a cycle cut where it closes, siblings of `$ref` ignored), with
// the members the bundle hoisted into the entry's own objects from other files removed again (the resolved tree has
// the entry's structure).

import { dereferenceSync } from "api-ref-bundler"
import { isObjectLike } from "../src/core/index.ts"
import { GRAPH_OPTIONS } from "../src/resolve/bundle.ts"
import type { Bundle } from "../src/resolve/index.ts"

/** The tree without the members of the entry's objects that the entry does not write. */
const withoutHoisted = (tree: unknown, entry: unknown): unknown => {
  if (!isObjectLike(tree) || Array.isArray(tree) || !isObjectLike(entry) || Object.hasOwn(entry, "$ref")) return tree
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(tree))
    if (Object.hasOwn(entry, key)) out[key] = withoutHoisted(Reflect.get(tree, key), Reflect.get(entry, key))
  return out
}

/** The bundle's data dereferenced, as the resolved tree of the lint should be. */
export const dereferenced = (bundled: Bundle): unknown => {
  const data = bundled.document.data
  if (!bundled.hasReferences || !isObjectLike(data)) return data
  const id = bundled.entry.source ?? "/entry.json"
  const tree: unknown = dereferenceSync(id, new Map([[id, data]]), GRAPH_OPTIONS)
  return bundled.bundled ? withoutHoisted(tree, bundled.entry.data) : tree
}
