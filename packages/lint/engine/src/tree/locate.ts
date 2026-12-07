// Where a local pointer leads in the raw document when every `$ref` object on the way is followed: the reference
// graph's resolution (api-ref-bundler 1.1.0 `resolveRef`, MIT), and whether a chain of references loops back without
// reaching content (the graph's `cycle-without-content`).
//
// The locations run on an explicit stack (one frame per `$ref` whose target is being located), so a chain of any length
// cannot overflow the stack. A `$ref` met again while its own target is being located is a loop. The target of a
// `$ref` located without meeting such a loop does not depend on where it was asked from, so it is kept per document:
// a chain of n references costs O(n) over all its members, not O(n²).

import { hasOwn, itemAt } from "@api-spec/lint-core"
import { isRefNode, localTokens, step } from "./pointer.ts"

const CYCLE: unique symbol = Symbol("cycle")

type Located = string[] | typeof CYCLE | undefined
/** The target of a `$ref` as the graph resolves it (a chain followed); CYCLE on a loop, undefined on a miss. */
type Inner = { readonly value: unknown; readonly location: string[] } | typeof CYCLE | undefined
type Ref = { readonly $ref: string }

/** A walk along a pointer: the value reached, where it is written, the next token's index. */
interface Cursor {
  value: unknown
  location: string[]
  i: number
}

/** One location in progress: of a `$ref`'s target (`text`), or of the outer pointer. */
interface Frame {
  readonly text: string | undefined
  readonly tokens: readonly string[]
  readonly at: Cursor
  /** The `$ref` object on the way whose target it waits for. */
  waiting: Ref | undefined
  /** It met a `$ref` in progress: its answer depends on where it was asked from and is not kept. */
  dirty: boolean
}

const known = new WeakMap<object, Map<string, Inner>>()

const memoOf = (root: unknown): Map<string, Inner> => {
  if (typeof root !== "object" || root === null) return new Map()
  let memo = known.get(root)
  if (memo === undefined) known.set(root, (memo = new Map<string, Inner>()))
  return memo
}

const advance = (at: Cursor, value: unknown, token: string): void => {
  at.value = value
  at.location = [...at.location, token]
  at.i++
}

const hasSiblings = (value: object): boolean => Object.keys(value).some((key) => key !== "$ref")

const tokenAt = (frame: Frame): string | undefined =>
  frame.at.i < frame.tokens.length ? itemAt(frame.tokens, frame.at.i) : undefined

/** Steps along the frame's pointer until it ends (its location) or meets a `$ref` object to go through. */
const walkFrame = (frame: Frame): { readonly ref: Ref } | { readonly located: Located } => {
  const at = frame.at
  for (;;) {
    const token = tokenAt(frame)
    const value = at.value
    if (isRefNode(value) && (token !== undefined || !hasSiblings(value))) return { ref: value }
    if (token === undefined) return { located: at.location }
    const next = step(value, token)
    if (!next.found) return { located: undefined }
    advance(at, next.value, token)
  }
}

/** Goes through the `$ref` object the frame waited for, with its target: null to go on, else the frame's end. */
const through = (frame: Frame, node: Ref, inner: Inner): { readonly located: Located } | null => {
  const at = frame.at
  const token = tokenAt(frame)
  if (inner === undefined) return { located: undefined }
  // through a sibling member: the only content a token can address where the `$ref` loops back, else merged
  if (token !== undefined && (inner === CYCLE || hasSiblings(node)) && hasOwn(node, token)) {
    advance(at, Reflect.get(node, token), token)
    return null
  }
  if (inner === CYCLE) return { located: CYCLE }
  at.value = inner.value
  at.location = inner.location
  return null
}

/** The value at a location (reached from the root by the same steps). */
const valueAt = (root: unknown, location: readonly string[]): unknown => {
  let value = root
  for (const token of location) value = step(value, token).value
  return value
}

/** One location run: the frames, the `$ref`s in progress, the document's kept targets. */
class Run {
  readonly frames: Frame[] = []
  readonly guard = new Set<string>()
  readonly memo: Map<string, Inner>
  readonly root: unknown

  constructor(root: unknown) {
    this.root = root
    this.memo = memoOf(root)
  }

  /** Opens a frame locating the pointer `tokens` (the target of `text`, when given). */
  open(tokens: readonly string[], text: string | undefined): void {
    if (text !== undefined) this.guard.add(text)
    this.frames.push({ text, tokens, at: { value: this.root, location: [], i: 0 }, waiting: undefined, dirty: false })
  }

  /** The target of a `$ref` when it is known now (a loop, kept, not local); else a frame is opened for it. */
  inner(node: Ref): { readonly inner: Inner } | undefined {
    const text = node.$ref
    if (this.guard.has(text)) {
      for (const frame of this.frames) frame.dirty = true
      return { inner: CYCLE }
    }
    if (this.memo.has(text)) return { inner: this.memo.get(text) }
    const tokens = localTokens(text)
    if (tokens === undefined) return { inner: undefined }
    this.open(tokens, text)
    return undefined
  }

  /** Closes the top frame with its location: the target it hands to the frame below. */
  close(text: string, dirty: boolean, located: Located): Inner {
    this.frames.pop()
    this.guard.delete(text)
    const inner =
      located === undefined || located === CYCLE ? located : { value: valueAt(this.root, located), location: located }
    if (!dirty) this.memo.set(text, inner)
    return inner
  }

  /** Runs the frames until the first one ends: its location (the outer pointer's) or its target (a `$ref`'s). */
  locate(): Located | Inner {
    let answer: Inner
    for (let frame = this.frames.at(-1); frame !== undefined; frame = this.frames.at(-1)) {
      const waited = frame.waiting
      frame.waiting = undefined
      const ended = waited === undefined ? null : through(frame, waited, answer)
      const next = ended ?? walkFrame(frame)
      if ("ref" in next) {
        frame.waiting = next.ref
        const now = this.inner(next.ref)
        if (now !== undefined) answer = now.inner
        continue
      }
      const { text } = frame
      if (text === undefined) return next.located
      answer = this.close(text, frame.dirty, next.located)
    }
    return answer
  }
}

/**
 * The location a local pointer reaches in the raw document when every `$ref` object on the way (and at the end,
 * unless it has members besides `$ref`) is followed: the reference graph's resolution (api-ref-bundler's
 * `resolveRef`). Undefined where it misses or loops.
 */
export const pointerLocation = (root: unknown, tokens: readonly string[]): string[] | undefined => {
  const run = new Run(root)
  run.open(tokens, undefined)
  const found = run.locate()
  // a copy: the locations of kept targets are shared
  return Array.isArray(found) ? [...found] : undefined
}

/** True when the chain of references from a `$ref` object loops back without reaching content (the graph's error). */
export const referenceLoops = (root: unknown, node: Ref): boolean => {
  const run = new Run(root)
  const now = run.inner(node)
  return (now === undefined ? run.locate() : now.inner) === CYCLE
}
