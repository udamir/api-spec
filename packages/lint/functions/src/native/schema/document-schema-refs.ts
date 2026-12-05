// Local `$ref` resolution on the bundle as Redocly's resolver answers it for the walk (Redocly CLI 2.87.0
// `packages/core/src/resolve.ts` `followRef`, `ref-utils.ts` `parseRef`, MIT, see NOTICE): the pointer's segments
// (`~1` and `~0` unescaped before URI decoding, empty segments dropped) followed through references on the way, a
// target that is itself a reference followed again, and the composed references (`$ref` with siblings) passed through
// kept as hops of the chain. References to other files are unresolved in the bundle (they failed to bundle), and so
// is a reference loop.

import { isPlainObject, type JsonPath } from "@aspec/lint-core"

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

/**
 * The resolutions of one document by `$ref` text. A resolution depends on the text only, and a text met again while it
 * is being followed is a loop (whatever reference object holds it: the path back to it closes a cycle through every
 * reference being followed), so one map both memoizes and detects loops: a chain of n references costs O(n), not the
 * O(n³) of following each reference's whole chain with a list of the references in progress.
 */
type Memo = Map<string, Followed | undefined>

/** One pointer segment from `at`; through the reference `at` is when the member is not its own. */
const stepInto = (root: unknown, at: Followed, segment: string, memo: Memo): Followed | undefined => {
  let parent = at.node
  let path = at.path
  if (member(parent, segment) === undefined && isRef(parent)) {
    const through = follow(root, parent, memo)
    if (through === undefined) return undefined
    path = through.path
    parent = through.node
  }
  const next = member(parent, segment)
  if (next === undefined) return undefined
  return { node: next, path: [...path, Array.isArray(parent) ? Number(segment) : segment], chain: [] }
}

/** Follows the pointer of `ref` (memoized; `undefined` while in progress, so a repeat is a loop). */
const follow = (root: unknown, ref: Ref, memo: Memo): Followed | undefined => {
  const text = String(ref["$ref"])
  if (memo.has(text)) return memo.get(text)
  memo.set(text, undefined)
  const found = followOnce(root, ref, memo)
  memo.set(text, found)
  return found
}

const followOnce = (root: unknown, ref: Ref, memo: Memo): Followed | undefined => {
  const segments = localSegments(String(ref["$ref"]))
  if (segments === undefined) return undefined
  let at: Followed | undefined = { node: root, path: [], chain: [] }
  for (const segment of segments) {
    at = stepInto(root, at, segment, memo)
    if (at === undefined) return undefined
  }
  const { node, path } = at
  if (!isRef(node)) return { node, path, chain: [] }
  const target = follow(root, node, memo)
  if (target === undefined) return undefined
  return Object.keys(node).length > 1 ? { ...target, chain: [{ node, path }, ...target.chain] } : target
}

const resolved = new WeakMap<object, Memo>()

/** The target of a reference, or undefined when it cannot be resolved; one resolution per document and `$ref`. */
export const resolveTreeRef = (root: unknown, ref: Ref): Target | undefined => {
  if (!isPlainObject(root)) return follow(root, ref, new Map())
  let memo = resolved.get(root)
  if (memo === undefined) {
    memo = new Map()
    resolved.set(root, memo)
  }
  return follow(root, ref, memo)
}

const loops = new WeakMap<object, WeakMap<Ref, boolean>>()

const loopMemo = (root: unknown): WeakMap<Ref, boolean> => {
  /* v8 ignore next -- a document root is an object */
  if (!isPlainObject(root)) return new WeakMap()
  let memo = loops.get(root)
  if (memo === undefined) {
    memo = new WeakMap()
    loops.set(root, memo)
  }
  return memo
}

/**
 * True when the reference's chain of references (each target found by its pointer, without following references on
 * the way) comes back to a reference of the chain: a loop that never reaches a value. Every reference of the chain
 * shares the answer (memoized per document), so checking each reference of a long chain stays linear.
 */
export const isRefLoop = (root: unknown, ref: unknown): boolean => {
  const memo = loopMemo(root)
  const chain = new Set<Ref>()
  let current: unknown = ref
  let loop = false
  while (isRef(current)) {
    const known = memo.get(current)
    if (known !== undefined || chain.has(current)) {
      loop = known ?? true
      break
    }
    chain.add(current)
    const segments = localSegments(String(current["$ref"]))
    if (segments === undefined) break
    current = segments.reduce<unknown>((node, segment) => member(node, segment), root)
  }
  for (const item of chain) memo.set(item, loop)
  return loop
}
