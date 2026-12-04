// Local `$ref` resolution on the bundle as Redocly's resolver answers it for the walk (Redocly CLI 2.87.0
// `packages/core/src/resolve.ts` `followRef`, `ref-utils.ts` `parseRef`, MIT, see NOTICE): the pointer's segments
// (`~1` and `~0` unescaped before URI decoding, empty segments dropped) followed through references on the way, a
// target that is itself a reference followed again, and the composed references (`$ref` with siblings) passed through
// kept as hops of the chain. References to other files are unresolved in the bundle (they failed to bundle), and so
// is a reference loop.

import { isPlainObject, type JsonPath } from "@fast-lint/core"

/** A composed reference a resolution passed through, and where it is. */
export interface Hop {
  readonly node: Readonly<Record<string, unknown>>
  readonly path: JsonPath
}

export interface Target {
  readonly node: unknown
  readonly path: JsonPath
  readonly chain: readonly Hop[]
}

type Ref = Readonly<Record<string, unknown>>

const isRef = (value: unknown): value is Ref => isPlainObject(value) && typeof value["$ref"] === "string"

const unescape = (segment: string): string => {
  const unescaped = segment.replaceAll("~1", "/").replaceAll("~0", "~")
  try {
    return decodeURIComponent(unescaped)
  } catch {
    return unescaped
  }
}

/** The pointer segments of a local reference; undefined for a reference to another file. */
const localSegments = (ref: string): string[] | undefined => {
  const parts = ref.split("#/")
  const uri = String(parts[0])
  if ((uri.endsWith("#") ? uri.slice(0, -1) : uri) !== "") return undefined
  return (parts.length > 1 ? String(parts[1]) : "")
    .split("/")
    .map(unescape)
    .filter((segment) => segment !== "")
}

/** One member of a node (own members of objects, items of arrays); undefined when there is none. */
const member = (node: unknown, segment: string): unknown => {
  if (Array.isArray(node)) return node[Number(segment)]
  return isPlainObject(node) && Object.hasOwn(node, segment) ? node[segment] : undefined
}

interface Followed {
  readonly node: unknown
  readonly path: JsonPath
  readonly chain: readonly Hop[]
}

/** One pointer segment from `at`; through the reference `at` is when the member is not its own. */
const stepInto = (root: unknown, at: Followed, segment: string, stack: readonly Ref[]): Followed | undefined => {
  let parent = at.node
  let path = at.path
  if (member(parent, segment) === undefined && isRef(parent)) {
    const through = follow(root, parent, stack)
    if (through === undefined) return undefined
    path = through.path
    parent = through.node
  }
  const next = member(parent, segment)
  if (next === undefined) return undefined
  return { node: next, path: [...path, Array.isArray(parent) ? Number(segment) : segment], chain: [] }
}

/** Follows the pointer of `ref`; `stack` holds the references being followed (a repeat is a loop). */
const follow = (root: unknown, ref: Ref, stack: readonly Ref[]): Followed | undefined => {
  if (stack.includes(ref)) return undefined
  const segments = localSegments(String(ref["$ref"]))
  if (segments === undefined) return undefined
  const inner = [...stack, ref]
  let at: Followed | undefined = { node: root, path: [], chain: [] }
  for (const segment of segments) {
    at = stepInto(root, at, segment, inner)
    if (at === undefined) return undefined
  }
  const { node, path } = at
  if (!isRef(node)) return { node, path, chain: [] }
  const target = follow(root, node, inner)
  if (target === undefined) return undefined
  return Object.keys(node).length > 1 ? { ...target, chain: [{ node, path }, ...target.chain] } : target
}

const resolved = new WeakMap<object, Map<string, Target | undefined>>()

/** The target of a reference, or undefined when it cannot be resolved; one resolution per document and `$ref`. */
export const resolveTreeRef = (root: unknown, ref: Ref): Target | undefined => {
  if (!isPlainObject(root)) return follow(root, ref, [])
  const text = String(ref["$ref"])
  const known = resolved.get(root) ?? new Map<string, Target | undefined>()
  resolved.set(root, known)
  if (!known.has(text)) known.set(text, follow(root, ref, []))
  return known.get(text)
}

/**
 * True when the reference's chain of references (each target found by its pointer, without following references on
 * the way) comes back to a reference of the chain: a loop that never reaches a value.
 */
export const isRefLoop = (root: unknown, ref: unknown): boolean => {
  const chain: Ref[] = []
  let current: unknown = ref
  while (isRef(current)) {
    if (chain.includes(current)) return true
    chain.push(current)
    const segments = localSegments(String(current["$ref"]))
    if (segments === undefined) return false
    current = segments.reduce<unknown>((node, segment) => member(node, segment), root)
  }
  return false
}
