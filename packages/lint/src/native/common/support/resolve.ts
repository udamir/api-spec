// Local references of a document: the value a `$ref` to `#/…` names, followed through chains of references.

import { fromPointer, getPath, isPlainObject } from "../../../core/index.ts"

/** The local reference of a value: its `$ref` when it is a string starting with `#`. */
export const localRef = (value: unknown): string | undefined => {
  const ref = isPlainObject(value) ? value["$ref"] : undefined
  return typeof ref === "string" && ref.startsWith("#") ? ref : undefined
}

/**
 * The value with its local references followed: the target of a `$ref` to `#/…` (and of the target's own `$ref`), the
 * value itself when it is no local reference, undefined when a target is missing or the chain is a cycle.
 */
export const resolveLocal = (root: unknown, value: unknown): unknown => {
  const seen = new Set<string>()
  let current = value
  for (let ref = localRef(current); ref !== undefined; ref = localRef(current)) {
    if (seen.has(ref)) return undefined
    seen.add(ref)
    current = getPath(root, fromPointer(ref))
  }
  return current
}
