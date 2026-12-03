// Maps a path of Spectral's resolved tree to the JSON pointer of the same node in the raw (unresolved) document:
// local `$ref`s are followed before every step, as json-ref-resolver substituted them.

import { getPath, getProp, isObject, isObjectLike, toPointer, type JsonPath } from "@fast-lint/core"
import { pointerToPath } from "../pointer.ts"

const MAX_HOPS = 64

interface Cursor {
  readonly node: unknown
  readonly path: readonly string[]
}

const target = (raw: unknown, ref: string): Cursor | undefined => {
  if (!ref.startsWith("#")) return undefined
  let path: string[]
  try {
    path = pointerToPath(ref)
  } catch {
    return undefined
  }
  const node = getPath(raw, path)
  return node === undefined ? undefined : { node, path }
}

/** Follows a chain of local references; `undefined` for an external, missing or endless one. */
const follow = (raw: unknown, cursor: Cursor): Cursor | undefined => {
  let at = cursor
  for (let hops = 0; isObject(at.node); hops++) {
    const ref = at.node["$ref"]
    if (typeof ref !== "string") return at
    const next = hops < MAX_HOPS ? target(raw, ref) : undefined
    if (next === undefined) return undefined
    at = next
  }
  return at
}

/** The raw pointer (`/a/b`) of the object at `path` of the resolved tree, or `undefined`. */
export const rawPointer = (raw: unknown, path: JsonPath): string | undefined => {
  let at: Cursor | undefined = { node: raw, path: [] }
  for (const segment of path) {
    at = follow(raw, at)
    if (at === undefined || !isObjectLike(at.node)) return undefined
    at = { node: getProp(at.node, segment), path: [...at.path, String(segment)] }
  }
  at = follow(raw, at)
  return at === undefined || !isObject(at.node) ? undefined : toPointer(at.path)
}
