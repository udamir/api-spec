// The walk's node step (design chapter 16 §16.5.2): what happens at one node, the hook of the walk kernel. The kernel
// sets the cursor (value, key, container, the kind node above, the scope) and calls `enter(state)`; the step settles
// the state, applies the scope, keeps the memo per (value, kind, scope), creates a frame for kind nodes only, runs the
// state's visitors and answers whether to descend (and with what), and which `$ref` target to visit next.

import {
  getProp,
  hasOwn,
  isObject,
  isObjectLike,
  itemAt,
  type JsonPath,
  type Segment,
  unescapePointerToken,
} from "@aspec/lint-core"
import type { Compiler } from "./compile.ts"
import type { RuleCtx } from "./context.ts"
import type { FollowWalk, ResolvedFollow } from "./follow-walk.ts"
import { isRefNode } from "./followed.ts"
import { Frame, type FrameHost } from "./frame.ts"
import { isNested, type Entry } from "./record.ts"
import type { Bound } from "./rules.ts"
import { slotOf, type State } from "./state.ts"
import { place, type View } from "./view.ts"

// next state per scope operation (rows: inherit, input, output, none, invert, flip) and state: 0 null, 1 request,
// 2 response, 3–5 the same inside callbacks and webhooks (inverted); the model's table
const TRANSITIONS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5],
  [1, 1, 1, 5, 5, 5],
  [2, 2, 2, 4, 4, 4],
  [0, 0, 0, 3, 3, 3],
  [3, 3, 3, 0, 0, 0],
  [0, 2, 1, 3, 5, 4],
]
const ACTIONS: Readonly<Record<string, number>> = { receive: 1, send: 2 }
const MAX_CHAIN = 64

/** The state after a position's scope operation; AsyncAPI 3 operations take it from their `action`. */
export const applyScope = (op: number, state: number, value: unknown): number => {
  if (op === 0) return state
  const row = op === 6 ? actionRow(getProp(value, "action")) : op
  return itemAt(itemAt(TRANSITIONS, row), state)
}

/** AsyncAPI 3 operation: `action: receive` is input, `send` is output, anything else no scope. */
const actionRow = (action: unknown): number => ACTIONS[typeof action === "string" ? action : ""] ?? 3

/** The `$ref` of a reference object; with `siblings`, a `$ref` next to other members is no reference. */
export const refOf = (value: object, siblings: boolean): string | undefined => {
  const ref = getProp(value, "$ref")
  if (typeof ref !== "string") return undefined
  if (siblings) for (const key in value) if (key !== "$ref" && hasOwn(value, key)) return undefined
  return ref
}

/** A resolved local reference: the target, where it is written, and the object it is a member of. */
export interface Resolved {
  readonly value: unknown
  readonly path: JsonPath
  readonly container: unknown
}

/** A node to visit next, where it is written: a `$ref` target with the site's kind and scope. */
export interface FollowTarget {
  readonly value: unknown
  readonly key: Segment | undefined
  readonly container: unknown
  readonly path: JsonPath
  readonly rules: State
  /** The site (or the schema with a `$ref` applicator) the target is visited below. */
  readonly site: Frame
}

/** The run a walker belongs to. */
export interface WalkerEnv {
  readonly compiler: Compiler
  readonly view: View
  readonly contexts: readonly RuleCtx[]
  readonly root: unknown
  readonly tagServices: boolean
  readonly frames: FrameHost
  /** A visitor or filter threw (the run reports the rule's `rule-error`). */
  failed(bound: Bound, stage: string, error: unknown): void
}

export class Walker {
  readonly env: WalkerEnv
  readonly host: FrameHost
  // the cursor, set by the kernel before `enter`
  value: unknown = undefined
  key: Segment | undefined = undefined
  container: unknown = undefined
  parent: Frame | null = null
  scope = 0
  /** The node is a followed target: it takes `scope` as is (its site applied it). */
  keep = false
  /** The path of the node: the first `depth` segments (the kernel overwrites the ones above, never shrinks it). */
  segs: Segment[] = []
  depth = 0
  // the answer of `enter`: the node's object and the state, parent and scope of its children
  childContainer: object = {}
  childRules: State
  childParent: Frame | null = null
  childScope = 0
  follow: FollowTarget | null = null
  /** The frame the node is (or was memoized as): a followed target's frame for its site. */
  entered: Frame | null = null
  /** The target `follow` positions continue into at the node (a `$ref` object), visited next at the node's path. */
  resolved: ResolvedFollow | null = null
  /** How the walk follows references; null: `follow` positions see every `$ref` object as written. */
  readonly followWalk: FollowWalk | null
  readonly #memo = new Map<object, Frame>()
  #head: Frame | undefined = undefined
  readonly #resolved = new Map<string, Resolved | null>()
  readonly #resolvedSiblings = new Map<string, Resolved | null>()
  readonly #positional = new Map<Resolved, State | null>()

  constructor(env: WalkerEnv, followWalk: FollowWalk | null = null) {
    this.env = env
    this.host = env.frames
    this.childRules = env.compiler.root
    this.followWalk = followWalk
  }

  /** The step at the cursor's node: true when the walk descends into its children (`childRules`, …). */
  enter(state: State): boolean {
    this.follow = null
    this.entered = null
    const settled = state.dynamic ? this.#settle(state) : state
    if (settled === null) return false
    const value = this.value
    if (!isObjectLike(value)) return this.#primitive(settled)
    this.childContainer = value
    if (settled.kind === "") return this.#structural(settled)
    if (Array.isArray(value)) return this.#pathOnly(settled, null, true)
    const ref = settled.deref ? refOf(value, settled.refSiblings) : undefined
    return ref === undefined ? this.#object(settled, value) : this.#site(settled, value, ref)
  }

  /**
   * The state of a node at a value-dependent position (`select`, `onArray`), and where `follow` positions see what the
   * resolved tree has: a member the bundle hoisted is not there, a `$ref` object splits the state.
   */
  #settle(state: State): State | null {
    const settled = this.env.compiler.settle(state, this.value, this.container)
    const walk = this.followWalk
    if (settled === null || !settled.follows || walk === null) return settled
    if (walk.hoisted(this.container, this.key)) return this.env.compiler.writtenPart(settled)
    const value = this.value
    return isRefNode(value) ? this.#split(settled, walk, value) : settled
  }

  /**
   * At a `$ref` object: the `follow` positions continue into the target (visited next, at this path), the others stay;
   * where the dereference keeps the `$ref` object, every position sees it as written, and its content raw.
   */
  #split(state: State, walk: FollowWalk, value: { readonly $ref: string }): State | null {
    const compiler = this.env.compiler
    const refs = walk.refs
    const followed = refs.follow(value, walk.writtenPath(this.segs, this.depth))
    if (followed === null) return compiler.asWritten(state)
    const part = compiler.followPart(state)
    this.resolved = {
      value: followed.value,
      chain: followed.chain,
      written: followed.written,
      rules: followed.raw ? compiler.asWritten(part) : part,
      key: this.key,
      container: this.container,
      parent: this.parent,
      scope: this.scope,
      depth: this.depth,
    }
    return compiler.writtenPart(state)
  }

  /** The node's path as written (below a followed target: the target's written path and the members below it). */
  writtenPath(): JsonPath {
    const walk = this.followWalk
    return walk === null ? this.segs.slice(0, this.depth) : walk.writtenPath(this.segs, this.depth)
  }

  /** True below a followed target. */
  get inFollowed(): boolean {
    return this.followWalk !== null && (this.followWalk.base !== null || this.followWalk.replayWritten !== null)
  }

  /** Replays the calls recorded below a followed target, under the path of the site (its first `depth` segments). */
  replay(entries: readonly Entry[], depth: number): void {
    const walk = this.followWalk
    /* v8 ignore next -- replay happens only in a walk that follows references */
    if (walk === null) return
    walk.replaying++
    try {
      this.#replayAll(walk, entries, depth)
    } finally {
      walk.replaying--
      walk.replayWritten = null
      this.depth = depth
    }
  }

  #replayAll(walk: FollowWalk, entries: readonly Entry[], depth: number): void {
    for (const entry of entries) {
      const at = depth + entry.rel.length
      for (let i = 0; i < entry.rel.length; i++) this.segs[depth + i] = itemAt(entry.rel, i)
      if (isNested(entry)) {
        this.#replayAll(walk, entry.sub, at)
        continue
      }
      this.depth = at
      this.value = entry.value
      this.key = entry.key
      this.container = entry.container
      this.scope = entry.scope
      walk.replayWritten = entry.written
      this.#dispatch(entry.list, null)
    }
  }

  #stateFor(state: State): number {
    const next = this.keep ? this.scope : applyScope(state.scopeOp, this.scope, this.value)
    return state.scopeFree ? next % 3 : next
  }

  #primitive(state: State): boolean {
    if (state.kind === "" || !state.primitive) {
      const run = state.kind === "" ? state : this.env.compiler.pathOnly(state)
      if (run !== null && run.pathVisitors.length > 0) this.#dispatch(run.pathVisitors, null)
      return false
    }
    const scope = this.#stateFor(state)
    const slot = slotOf(state, false, scope, this.env.tagServices)
    const visitors = state.visitorsAt(slot)
    if (visitors.length === 0 && !this.keep) return false
    const frame = new Frame(this, state, scope, state.labelsAt(slot))
    this.entered = frame
    if (visitors.length > 0) this.#dispatch(visitors, frame)
    return false
  }

  #structural(state: State): boolean {
    const scope = this.#stateFor(state)
    if (state.pathVisitors.length > 0) this.#dispatch(state.pathVisitors, null)
    return state.leaf ? false : this.#descend(state, this.parent, scope)
  }

  /** The path positions of a node whose kind work is done or absent: no kind node below it. */
  #pathOnly(state: State, frame: Frame | null, run: boolean): boolean {
    const only = this.env.compiler.pathOnly(state)
    if (only === null) return false
    if (run && only.pathVisitors.length > 0) this.#dispatch(only.pathVisitors, frame)
    return this.#descend(only, this.parent, this.scope)
  }

  #descend(rules: State, parent: Frame | null, scope: number): boolean {
    this.childRules = rules
    this.childParent = parent
    this.childScope = scope
    return true
  }

  #object(state: State, value: object): boolean {
    const scope = this.#stateFor(state)
    const existing = this.#find(value, state.kindId, scope)
    if (existing !== undefined) {
      this.entered = existing
      return this.#pathOnly(state, existing, true)
    }
    const slot = slotOf(state, state.enumLike && Array.isArray(getProp(value, "enum")), scope, this.env.tagServices)
    const frame = this.#remember(new Frame(this, state, scope, state.labelsAt(slot)), value)
    this.entered = frame
    const visitors = state.visitorsAt(slot)
    if (visitors.length > 0) this.#dispatch(visitors, frame)
    if (state.refSiblings) {
      const ref = getProp(value, "$ref")
      if (typeof ref === "string") this.follow = this.#followOf(state, ref, frame)
    }
    return state.leaf ? false : this.#descend(state, frame, scope)
  }

  /** A `$ref` site: the reference kind's visitors, then its target at its written path with the site's kind. */
  #site(state: State, value: object, ref: string): boolean {
    const scope = this.#stateFor(state)
    const existing = this.#find(value, state.refKindId, scope)
    if (existing !== undefined) {
      this.entered = existing
      return this.#pathOnly(state, existing, true)
    }
    const site = this.#remember(new Frame(this, state, scope, null), value)
    this.entered = site
    const follow = this.#followOf(state, ref, site)
    const visitors = state.siteVisitors()
    if (visitors.length > 0) {
      const target = follow === null ? undefined : follow.value
      const targetKind = isObject(target) ? follow?.rules.kind : undefined
      this.env.view.site = { ref, targetKind, targetPath: follow?.path }
      this.#dispatch(visitors, site)
      this.env.view.site = undefined
    }
    // the site's path visitors ran with its kind visitors
    const descends = this.#pathOnly(state, site, false)
    this.follow = follow
    return descends
  }

  /** The frame of (value, kind, scope) if visited; keeps the value's memo head for `#remember`. */
  #find(value: object, kindId: number, scope: number): Frame | undefined {
    const head = this.#memo.get(value)
    this.#head = head
    for (let f: Frame | null = head ?? null; f !== null; f = f.next)
      if (f.kindId === kindId && f.state === scope) return f
    return undefined
  }

  /** Records a frame of the value `#find` looked up last. */
  #remember(frame: Frame, value: object): Frame {
    const head = this.#head
    if (head === undefined) this.#memo.set(value, frame)
    else {
      frame.next = head.next
      head.next = frame
    }
    return frame
  }

  /**
   * True when the value of `frame` was visited before with a kind of `kinds` (a rule's `once` set). Called right after
   * the frame was remembered: the other frames of its value are the chain of the head `#find` saw.
   */
  #seenBefore(frame: Frame, kinds: Uint8Array): boolean {
    if (!isObjectLike(frame.value)) return false
    for (let f: Frame | null | undefined = this.#head; f !== undefined && f !== null; f = f.next)
      if (f !== frame && kinds[f.kindId] === 1) return true
    return false
  }

  #dispatch(list: readonly Bound[], frame: Frame | null): void {
    const walk = this.followWalk
    if (walk !== null) walk.record(list, this)
    const view = this.env.view
    view.value = this.value
    view.key = this.key
    view.container = this.container
    view.state = frame === null ? this.scope : frame.state
    place(view, frame, frame === null ? this.parent : frame.parentNode)
    const contexts = this.env.contexts
    for (const b of list) {
      if (this.#skips(b, frame)) continue
      const ctx = contexts[b.rule.index]
      /* v8 ignore next -- every rule of the program has a context */
      if (ctx === undefined) continue
      this.#call(b, view, ctx)
    }
  }

  /** One visitor at the node: its filter, then the visitor; a throw is the rule's `rule-error`. */
  #call(b: Bound, view: View, ctx: RuleCtx): void {
    let stage = "when"
    try {
      if (b.when === undefined || b.when(view, ctx)) {
        stage = b.call
        b.visit(view, ctx)
      }
    } catch (error) {
      this.env.failed(b, stage, error)
    }
  }

  #skips(b: Bound, frame: Frame | null): boolean {
    if (b.byKind) return b.rule.once !== undefined && frame !== null && this.#seenBefore(frame, b.rule.once)
    const kinds = b.kinds
    return kinds !== undefined && !kinds.has(this.env.view.kind) && !this.env.view.labels.some((l) => kinds.has(l))
  }

  /** The target of `ref` as the next node to visit: its written path, the position's state (or the base), the site. */
  #followOf(state: State, ref: string, site: Frame): FollowTarget | null {
    const target = this.#resolve(ref, state.refSiblings)
    if (target === null) return null
    let positional = this.#positional.get(target)
    if (positional === undefined) this.#positional.set(target, (positional = this.#positionalState(target.path)))
    const rules = positional !== null && positional.kind === state.kind ? positional : this.env.compiler.baseOf(state)
    return { value: target.value, key: target.path.at(-1), container: target.container, path: target.path, rules, site }
  }

  #resolve(ref: string, siblings: boolean): Resolved | null {
    const cache = siblings ? this.#resolvedSiblings : this.#resolved
    let result = cache.get(ref)
    if (result === undefined) cache.set(ref, (result = resolveChain(this.env.root, ref, siblings)))
    return result
  }

  /** The state of the kind-tree position at a written path (the model's `positionalRule`), without path positions. */
  #positionalState(path: JsonPath): State | null {
    const compiler = this.env.compiler
    let state: State | null = compiler.baseOf(compiler.root)
    let value = this.env.root
    let container: unknown = undefined
    for (const segment of path) {
      const settled: State | null = state === null ? null : compiler.settle(state, value, container)
      state = settled === null ? null : compiler.resolve(settled, String(segment))
      container = value
      value = getProp(value, segment)
    }
    const settled = state === null ? null : compiler.settle(state, value, container)
    return settled?.struct === undefined ? null : settled
  }
}

/** A local reference resolved through reference chains (at most 64 steps); null when it does not resolve. */
export const resolveChain = (root: unknown, ref: string, siblings: boolean): Resolved | null => {
  let current: string | undefined = ref
  for (let step = 0; step < MAX_CHAIN && current?.startsWith("#"); step++) {
    const path = fragmentPath(current)
    // the container is the root for the root itself (`#`)
    let container: unknown = root
    let value: unknown = root
    for (const segment of path) {
      if (!isObjectLike(value) || !hasOwn(value, segment)) return null
      container = value
      value = Reflect.get(value, segment)
    }
    if (value === undefined) return null
    current = isObjectLike(value) ? refOf(value, siblings) : undefined
    if (current === undefined) return { value, path, container }
  }
  return null
}

/**
 * The path of a `#`-fragment pointer, as core's `fromPointer`: each token `%`-decoded (kept as written when malformed),
 * then unescaped (`~1`, `~0`); tokens with neither `%` nor `~` (almost all) are kept as they are.
 */
const fragmentPath = (pointer: string): string[] => {
  const body = pointer.slice(1)
  if (body === "") return []
  const tokens = body.slice(body.startsWith("/") ? 1 : 0).split("/")
  for (let i = 0; i < tokens.length; i++) {
    /* v8 ignore next -- the index is below the token count */
    const token = tokens[i] ?? ""
    if (token.includes("%")) tokens[i] = unescapePointerToken(safeDecode(token))
    else if (token.includes("~")) tokens[i] = unescapePointerToken(token)
  }
  return tokens
}

const safeDecode = (token: string): string => {
  try {
    return decodeURIComponent(token)
  } catch {
    return token
  }
}
