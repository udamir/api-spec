// The walk's node step (design chapter 16 §16.5.2): what happens at one node, the hook of the walk kernel. The kernel
// sets the cursor (value, key, container, the kind node above, the scope) and calls `enter(state)`; the step settles
// the state, applies the scope, keeps the memo per (value, kind, scope), creates a frame for kind nodes only, runs the
// state's visitors and answers whether to descend (and with what), and which `$ref` target to visit next.

import { getProp, isObject, isObjectLike, itemAt, type JsonPath, type Segment } from "../../core/index.ts"
import type { Compiler } from "./compile.ts"
import type { RuleCtx } from "./context.ts"
import type { FollowWalk, ResolvedFollow, TargetSite, WrittenRecording } from "./follow-walk.ts"
import { isRefNode } from "./followed.ts"
import { Frame, type FrameHost } from "./frame.ts"
import { isNested, keptBound, type Entry, type Recorder } from "./record.ts"
import type { Bound } from "./rules.ts"
import { refOf, resolveChain, type Resolved } from "./chain.ts"
import { followsReferences } from "./reach.ts"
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

/** A recording being replayed: its entries, the next one, and the site its calls take their place from. */
interface Replaying {
  readonly entries: readonly Entry[]
  index: number
  readonly site: TargetSite
}

/** The state after a position's scope operation; AsyncAPI 3 operations take it from their `action`. */
export const applyScope = (op: number, state: number, value: unknown): number => {
  if (op === 0) return state
  const row = op === 6 ? actionRow(getProp(value, "action")) : op
  return itemAt(itemAt(TRANSITIONS, row), state)
}

/** AsyncAPI 3 operation: `action: receive` is input, `send` is output, anything else no scope. */
const actionRow = (action: unknown): number => ACTIONS[typeof action === "string" ? action : ""] ?? 3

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

/** The `leave` visitors of a kind node, run when its children's level closes. */
export interface PendingLeave {
  readonly frame: Frame
  readonly key: Segment | undefined
  readonly container: unknown
  /** The node's path length. */
  readonly depth: number
  readonly list: readonly Bound[]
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
  /**
   * What runs when the node's children's level closes (set when it descends): its `leave` visitors, or the end of the
   * recording of a target at its written place.
   */
  childLeave: PendingLeave | WrittenRecording | null = null
  /** The target `follow` positions continue into at the node (a `$ref` object), visited next at the node's path. */
  resolved: ResolvedFollow | null = null
  /** How the walk follows references; null: `follow` positions see every `$ref` object as written. */
  readonly followWalk: FollowWalk | null
  /** The frames per value, the walk memo; null when no object can be reached twice (`followsReferences`). */
  readonly #memo: Map<object, Frame> | null
  #head: Frame | undefined = undefined
  readonly #resolved = new Map<string, Resolved | null>()
  readonly #resolvedSiblings = new Map<string, Resolved | null>()
  readonly #positional = new Map<Resolved, State | null>()

  constructor(env: WalkerEnv, followWalk: FollowWalk | null = null) {
    this.env = env
    this.host = env.frames
    this.childRules = env.compiler.root
    this.followWalk = followWalk
    this.#memo = followWalk === null && !followsReferences(env.compiler.tree) ? null : new Map<object, Frame>()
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
    return this.followWalk?.inTarget === true
  }

  /** Replays the calls recorded below a target at its site (the site's path, key and container). */
  replay(entries: readonly Entry[], site: TargetSite): void {
    const walk = this.followWalk
    /* v8 ignore next -- replay happens only in a walk that follows references */
    if (walk === null) return
    walk.replaying++
    try {
      this.#replayAll(walk, entries, site)
    } finally {
      walk.replaying--
      walk.replayCall = null
      this.depth = site.depth
    }
  }

  /**
   * The calls of a recording at a site: the target's own calls take the site's key and container. Nested recordings
   * are replayed from an explicit stack (no recursion: targets nested to any depth cannot overflow the stack).
   */
  #replayAll(walk: FollowWalk, entries: readonly Entry[], site: TargetSite): void {
    const stack: Replaying[] = [{ entries, index: 0, site }]
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const entry = top.entries[top.index++]
      if (entry === undefined) {
        stack.pop()
        continue
      }
      const depth = top.site.depth
      const at = depth + entry.rel.length
      for (let i = 0; i < entry.rel.length; i++) this.segs[depth + i] = itemAt(entry.rel, i)
      if (isNested(entry)) {
        stack.push({ entries: entry.sub, index: 0, site: { depth: at, key: entry.key, container: entry.container } })
        continue
      }
      const root = entry.rel.length === 0
      this.depth = at
      this.value = entry.value
      this.key = root ? top.site.key : entry.key
      this.container = root ? top.site.container : entry.container
      this.scope = entry.scope
      walk.replayCall = entry
      this.#dispatch(entry.list, null)
    }
  }

  #stateFor(state: State): number {
    const next = this.keep ? this.scope : applyScope(state.scopeOp, this.scope, this.value)
    return state.scopeFree ? next % 3 : next
  }

  #primitive(state: State): boolean {
    if (state.kind === "" || !state.primitive) return this.#primitivePath(state)
    const scope = this.#stateFor(state)
    const slot = slotOf(state, false, scope, this.env.tagServices)
    const visitors = state.visitorsAt(slot)
    if (visitors.length === 0 && !this.keep && !state.leaves) return false
    const frame = new Frame(this, state, scope, state.labelsAt(slot))
    this.entered = frame
    if (visitors.length > 0) this.#dispatch(visitors, frame)
    if (state.leaves) this.#leaveAfter(state.leavesAt(slot), frame, false)
    return false
  }

  /** A primitive at a position that is no kind node: its path visitors. */
  #primitivePath(state: State): false {
    const run = state.kind === "" ? state : this.env.compiler.pathOnly(state)
    if (run !== null && run.pathVisitors.length > 0) this.#dispatch(run.pathVisitors, null)
    return false
  }

  #structural(state: State): boolean {
    const scope = this.#stateFor(state)
    const walk = this.followWalk
    const value = this.value
    if (walk !== null && walk.recordsWritten(value, state)) return this.#writtenTarget(state, walk, scope, value)
    if (state.pathVisitors.length > 0) this.#dispatch(state.pathVisitors, null)
    return state.leaf ? false : this.#descend(state, this.parent, scope)
  }

  /**
   * A `$ref` target at its written place, in a state whose follow part a followed site can have: what a followed site
   * recorded is replayed here when the state is that part; else the calls of its `follow: "resolved"` rules below it
   * are recorded for the followed sites, unless they were (a recording ends when the target's children close).
   */
  #writtenTarget(state: State, walk: FollowWalk, scope: number, value: object): boolean {
    const site: TargetSite = { depth: this.depth, key: this.key, container: this.container }
    const followed = this.env.compiler.followPart(state)
    const recorded = walk.recorded(value, followed)
    if (recorded !== undefined && followed === state) {
      this.replay(recorded, site)
      walk.nest(recorded, this.segs, site)
      return false
    }
    // a state of path positions only is never a leaf: the walk descends, and the recording ends with the children
    if (recorded === undefined && walk.startWritten(value, followed, this, followed !== state))
      this.childLeave = { site }
    if (state.pathVisitors.length > 0) this.#dispatch(state.pathVisitors, null)
    return this.#descend(state, this.parent, scope)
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
    const descends = state.leaf ? false : this.#descend(state, frame, scope)
    if (state.leaves) this.#leaveAfter(state.leavesAt(slot), frame, descends)
    return descends
  }

  /** The node's `leave` visitors (those `once` admits): run now, or when its children's level closes. */
  #leaveAfter(leaves: readonly Bound[], frame: Frame, descends: boolean): void {
    const list = leaves.filter((b) => !this.#skips(b, frame))
    if (list.length === 0) return
    if (!descends) return this.#call(list, frame)
    this.childLeave = { frame, key: this.key, container: this.container, depth: this.depth, list }
  }

  /** Runs `leave` visitors at their node after its children, or ends the recording of a target at its written place. */
  leave(pending: PendingLeave | WrittenRecording): void {
    if (!("frame" in pending)) return this.followWalk?.end(this.segs, pending.site)
    const frame = pending.frame
    this.depth = pending.depth
    this.value = frame.value
    this.key = pending.key
    this.container = pending.container
    this.#call(pending.list, frame)
  }

  /** Calls visitors at a node without the `once` and kind filters (applied when they were chosen). */
  #call(list: readonly Bound[], frame: Frame): void {
    const view = this.env.view
    view.value = this.value
    view.key = this.key
    view.container = this.container
    view.state = frame.state
    place(view, frame, frame.parentNode)
    for (const b of list) {
      const ctx = this.env.contexts[b.rule.index]
      /* v8 ignore next -- every rule of the program has a context */
      if (ctx !== undefined) this.#callOne(b, view, ctx)
    }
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
    const head = this.#memo?.get(value)
    this.#head = head
    for (let f: Frame | null = head ?? null; f !== null; f = f.next)
      if (f.kindId === kindId && f.state === scope) return f
    return undefined
  }

  /** Records a frame of the value `#find` looked up last. */
  #remember(frame: Frame, value: object): Frame {
    const head = this.#head
    if (head === undefined) this.#memo?.set(value, frame)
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
    const recorder = this.followWalk?.recording ?? null
    if (recorder !== null) return this.#dispatchRecorded(list, recorder)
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
      this.#callOne(b, view, ctx)
    }
  }

  /** One visitor at the node: its filter, then the visitor; a throw is the rule's `rule-error`. False: filtered out. */
  #callOne(b: Bound, view: View, ctx: RuleCtx): boolean {
    let stage = "when"
    try {
      if (b.when !== undefined && !b.when(view, ctx)) return false
      stage = b.call
      b.visit(view, ctx)
    } catch (error) {
      this.env.failed(b, stage, error)
    }
    return true
  }

  /**
   * A dispatch below a followed target that is being recorded (path visitors, no frame): what a replay calls again.
   * A stable filter's outcome is kept (a replay calls the visitor without it, or not at all), except at the target
   * itself, whose key changes with the site.
   */
  #dispatchRecorded(list: readonly Bound[], recorder: Recorder): void {
    const view = this.env.view
    view.value = this.value
    view.key = this.key
    view.container = this.container
    view.state = this.scope
    place(view, null, this.parent)
    const atTarget = recorder.depth === this.depth
    const kept: Bound[] = []
    for (const b of list) {
      if (this.#skips(b, null)) continue
      const ctx = this.env.contexts[b.rule.index]
      /* v8 ignore next -- every rule of the program has a context */
      if (ctx === undefined) continue
      const keep = keptBound(b, this.#callOne(b, view, ctx), recorder, atTarget)
      if (keep !== undefined) kept.push(keep)
    }
    if (kept.length > 0) this.followWalk?.record(recorder, kept, this)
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

export { refOf, resolveChain, type Resolved } from "./chain.ts"
