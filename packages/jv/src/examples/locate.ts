// Reproduces the behaviour of json-ref-resolver's resolved tree: maps a path of Spectral's resolved tree to the JSON
// pointer of the same node in the raw (unresolved) document: local `$ref`s are followed before every step, as
// json-ref-resolver substituted them. The target of each reference text is looked up once per document (a large
// document repeats the same `$ref`s at thousands of sites).

import { getProp, isObject, isObjectLike, type JsonPath } from "../base.ts"
import { getPath, pointerToPath, toPointer } from "./json.ts"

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

const targets = new WeakMap<object, Map<string, Cursor | undefined>>()

/** `target`, remembered per document and reference text. */
const cachedTarget = (raw: object, ref: string): Cursor | undefined => {
  let known = targets.get(raw)
  if (known === undefined) {
    known = new Map()
    targets.set(raw, known)
  }
  if (known.has(ref)) return known.get(ref)
  const found = target(raw, ref)
  known.set(ref, found)
  return found
}

/** Follows a chain of local references from `node`: its target, `null` for a node that is not one, `undefined` for an external, missing or endless one. */
const follow = (raw: object, node: unknown): Cursor | null | undefined => {
  let at: Cursor | null = null
  for (let hops = 0; ; hops++) {
    const current: unknown = at === null ? node : at.node
    const ref: unknown = isObject(current) ? current["$ref"] : undefined
    if (typeof ref !== "string") return at
    const next: Cursor | undefined = hops < MAX_HOPS ? cachedTarget(raw, ref) : undefined
    if (next === undefined) return undefined
    at = next
  }
}

/** The raw pointer (`/a/b`) of the object at `path` of the resolved tree, or `undefined`. */
export const rawPointer = (raw: object, path: JsonPath): string | undefined => {
  let node: unknown = raw
  let segments: string[] = []
  const settle = (): boolean => {
    const found = follow(raw, node)
    if (found === undefined) return false
    if (found !== null) {
      node = found.node
      segments = [...found.path]
    }
    return true
  }
  for (const segment of path) {
    if (!settle() || !isObjectLike(node)) return undefined
    node = getProp(node, segment)
    segments.push(String(segment))
  }
  return settle() && isObject(node) ? toPointer(segments) : undefined
}
