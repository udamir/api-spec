// Local `$ref` resolution on the bundle as Redocly's resolver answers it for the walk (Redocly CLI 2.87.0
// `packages/core/src/resolve.ts` `followRef`, `ref-utils.ts` `parseRef`, MIT, see NOTICE): the pointer's segments
// (`~1` and `~0` unescaped before URI decoding, empty segments dropped) followed through references on the way, a
// target that is itself a reference followed again, and the first composed reference (`$ref` with siblings) passed
// through kept as the hop of the chain. References to other files are unresolved in the bundle (they failed to
// bundle), and so is a reference loop.
//
// The resolution runs on an explicit stack (no recursion), so a chain of any length cannot overflow the stack.

import { isPlainObject, itemAt, type JsonPath } from "../../../core/index.ts"

/** A composed reference a resolution passed through, and where it is. */
export interface Hop {
  readonly node: Readonly<Record<string, unknown>>
  readonly path: JsonPath
}

export interface Target {
  readonly node: unknown
  readonly path: JsonPath
  /** The first composed reference the resolution passed through (the rest of the chain follows from it). */
  readonly hop: Hop | undefined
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

/**
 * The resolutions of one document by `$ref` text. A resolution depends on the text only, and a text met again while it
 * is being followed is a loop (whatever reference object holds it: the path back to it closes a cycle through every
 * reference being followed), so one map both memoizes and detects loops: a chain of n references costs O(n), not the
 * O(n³) of following each reference's whole chain with a list of the references in progress.
 */
type Memo = Map<string, Target | undefined>

const ROOT_PATH: JsonPath = []

/** What a step of a resolution gives: its end (the target, or undefined when it misses), or a reference to follow. */
interface Ended {
  readonly done: true
  readonly target: Target | undefined
}

type Step = Ended | { readonly done: false; readonly ref: Ref }

const ended = (target: Target | undefined): Ended => ({ done: true, target })

/** One reference being followed: its pointer, how far along it is, and the reference it waits for. */
interface Pending {
  readonly text: string
  readonly segments: readonly string[]
  /** The next segment. */
  index: number
  node: unknown
  path: JsonPath
  /** The reference met before the next segment (or at the end) that is followed first. */
  waiting: Ref | undefined
}

/** Starts following `ref`: its answer when known (memoized, in progress or not local), else a pending resolution. */
const start = (ref: Ref, root: unknown, memo: Memo): Pending | Ended => {
  const text = String(ref["$ref"])
  if (memo.has(text)) return ended(memo.get(text))
  memo.set(text, undefined)
  const segments = localSegments(text)
  if (segments === undefined) return ended(undefined)
  return { text, segments, index: 0, node: root, path: ROOT_PATH, waiting: undefined }
}

/** Continues a resolution with the target of the reference it waited for. */
const resume = (at: Pending, waited: Ref, through: Target | undefined): Step | undefined => {
  at.waiting = undefined
  if (through === undefined) return ended(undefined)
  if (at.index < at.segments.length) {
    at.node = through.node
    at.path = through.path
    return undefined
  }
  // the pointer ended at a reference: its target, with the reference as the first hop when it is composed
  const hop = Object.keys(waited).length > 1 ? { node: waited, path: at.path } : through.hop
  return ended({ node: through.node, path: through.path, hop })
}

/** Advances a resolution until it ends or meets a reference to follow first (the resolution then waits for it). */
const advance = (at: Pending, through: Target | undefined): Step => {
  const waited = at.waiting
  // the segment after a reference followed on the way is read from its target (no reference) as it is
  let resumed = false
  if (waited !== undefined) {
    const step = resume(at, waited, through)
    if (step !== undefined) return step
    resumed = true
  }
  for (; at.index < at.segments.length; at.index++) {
    const segment = itemAt(at.segments, at.index)
    const parent = at.node
    const next = member(parent, segment)
    if (next === undefined && !resumed && isRef(parent)) {
      at.waiting = parent
      return { done: false, ref: parent }
    }
    resumed = false
    if (next === undefined) return ended(undefined)
    at.node = next
    at.path = [...at.path, Array.isArray(parent) ? Number(segment) : segment]
  }
  if (!isRef(at.node)) return ended({ node: at.node, path: at.path, hop: undefined })
  at.waiting = at.node
  return { done: false, ref: at.node }
}

/** Follows the pointer of `ref` (memoized; `undefined` while in progress, so a repeat is a loop), without recursion. */
const follow = (root: unknown, ref: Ref, memo: Memo): Target | undefined => {
  const first = start(ref, root, memo)
  if (!("text" in first)) return first.target
  const stack: Pending[] = [first]
  let answer: Target | undefined
  for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
    const step = advance(top, answer)
    answer = undefined
    if (step.done) {
      memo.set(top.text, step.target)
      stack.pop()
      answer = step.target
      continue
    }
    const inner = start(step.ref, root, memo)
    if ("text" in inner) stack.push(inner)
    else answer = inner.target
  }
  return answer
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
