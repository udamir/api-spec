// Local references: the value a `$ref` written in the document points to, followed through chains of references.

import { fromPointer, getPath, getString } from "../../../core/index.ts"

/** Longest chain of references followed (a longer one, or a cycle, gives undefined). */
const MAX_HOPS = 32

/**
 * The value itself, or the target of its local `$ref` (`#/...`), followed through chains; undefined for a reference
 * that does not resolve or is part of a cycle. A reference to another file stays as written (the bundle holds the
 * other files' targets locally).
 */
export const resolveLocal = (root: unknown, value: unknown): unknown => {
  let current = value
  for (let hops = 0; hops < MAX_HOPS; hops += 1) {
    const ref = getString(current, "$ref")
    if (ref === undefined || !ref.startsWith("#")) return current
    current = getPath(root, fromPointer(ref))
  }
  return undefined
}
