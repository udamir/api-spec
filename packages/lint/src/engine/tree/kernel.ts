// The walk kernel (design chapter 16 §16.5.2, TR-04): an iterative pre-order walk in document key order with an
// explicit stack, implementing the subset of json-crawl 1.3's hook protocol the engine uses: child rules resolved per
// key (`resolveRules`), one reused context (the walker's cursor), `follow` (a node visited next at its written path,
// before the current node's children) and `done`, plus `prune` (a child without a state gets no hook call at all).
// No recursion, so document depth cannot overflow the stack.

import { itemAt, type JsonPath, type Segment } from "../../core/index.ts"
import type { Compiler } from "./compile.ts"
import { Counts, OpenObjects } from "./counts.ts"
import { isResolvedFollow, type ResolvedFollow, type WrittenRecording } from "./follow-walk.ts"
import type { Chain } from "./links.ts"
import type { Frame } from "./frame.ts"
import type { State } from "./state.ts"
import type { FollowTarget, PendingLeave, Walker } from "./walker.ts"

/** One open container (or a pending follow target) of the walk. */
class Level {
  constructor(rules: State) {
    this.rules = rules
  }

  container: object = {}
  /** Object keys (null for an array). */
  keys: readonly string[] | null = null
  /** The state of every child (no key of the container's state is special), once known; undefined: per key. */
  uniform: State | null | undefined = undefined
  index = 0
  length = 0
  rules: State
  parent: Frame | null = null
  scope = 0
  /** Path length of the children's container. */
  depth = 0
  /** A pending `$ref` target, or a target of `follow` positions (the level has no children of its own). */
  follow: FollowTarget | ResolvedFollow | null = null
  /** The path (and its length) to restore when the level closes (it held a follow target's subtree). */
  restore: Segment[] | null = null
  restoreDepth = 0
  /**
   * What runs when the level closes: the target of `follow` positions whose subtree it holds (its walk state is
   * restored), the `leave` visitors of the kind node whose children it holds, or the end of the recording of the
   * target at its written place whose children it holds.
   */
  closing: ResolvedFollow | PendingLeave | WrittenRecording | null = null
  /** It recorded the target's calls. */
  recording = false
  /** The chain of the followed target it walks (not of one it replays). */
  chain: Chain | null = null
  restoreBase: JsonPath | null = null
  restoreBaseDepth = 0
}

/** A level holding a target has no container of its own (`isOpen`). */
const NONE: object = Object.freeze({})

export class Kernel {
  readonly #walker: Walker
  readonly #compiler: Compiler
  readonly #levels: Level[] = []
  #top = -1
  /** The level at `#top`. */
  #level: Level | null = null
  /**
   * In a walk that follows references: the containers of the open levels, and the `$ref` objects on the chains of the
   * open followed targets (the followed walk asks about them at every `$ref` it decides: a set, not a scan of the
   * levels, keeps that O(1) at any depth).
   */
  readonly #containers: OpenObjects | null
  readonly #chains = new Counts()

  constructor(walker: Walker, compiler: Compiler) {
    this.#walker = walker
    this.#compiler = compiler
    this.#containers = walker.followWalk === null ? null : new OpenObjects()
    walker.followWalk?.drivenBy(this)
  }

  /** True when the object is the container of an open level: its dereference is in progress. */
  isOpen(value: object): boolean {
    /* v8 ignore next -- only a walk that follows references asks */
    return this.#containers?.has(value) ?? false
  }

  /** True when the `$ref` object is on the chain of an open followed target: its resolution is in progress. */
  isResolving(node: object): boolean {
    return this.#chains.has(node)
  }

  /** Some `$ref`'s pointer reaches the object: `isCalm` counts the open levels that hold it. */
  probe(value: object): void {
    this.#containers?.probe(value)
  }

  /** No object a `$ref`'s pointer reaches is an open container, and no followed target's chain is open. */
  isCalm(): boolean {
    /* v8 ignore next -- only a walk that follows references asks */
    return this.#chains.empty && (this.#containers?.probesOpen ?? 0) === 0
  }

  /** Walks `root` from the program's root state. */
  run(root: unknown, rules: State): void {
    const walker = this.#walker
    walker.segs = []
    walker.depth = 0
    walker.value = root
    walker.key = undefined
    walker.container = undefined
    walker.parent = null
    walker.scope = 0
    walker.keep = false
    this.#after(walker.enter(rules))
    while (this.#top >= 0) this.#step()
  }

  #step(): void {
    const level = this.#level
    /* v8 ignore next -- the loop runs while a level is open */
    if (level === null) return
    if (level.follow !== null) return this.#visitFollow(level, level.follow)
    if (level.index >= level.length) return this.#close(level)
    const index = level.index++
    const keys = level.keys
    /* v8 ignore next -- the index is below the key count */
    const key: Segment = keys === null ? index : (keys[index] ?? "")
    const rules = level.uniform === undefined ? this.#compiler.resolve(level.rules, key) : level.uniform
    if (rules === null || rules.pruned) return
    const walker = this.#walker
    const container = level.container
    const value: unknown = Reflect.get(container, key)
    const depth = level.depth
    walker.segs[depth] = key
    walker.depth = depth + 1
    walker.value = value
    walker.key = key
    walker.container = container
    walker.parent = level.parent
    walker.scope = level.scope
    walker.keep = false
    this.#after(walker.enter(rules))
  }

  /**
   * After a node's step: its children's level, then its follow target on top, the target of its `follow` positions
   * above (each visited before the children).
   */
  #after(descends: boolean): void {
    const walker = this.#walker
    const follow = walker.follow
    if (descends) this.#open(walker.childContainer, walker.depth, walker.childRules)
    if (follow !== null) this.#push(follow.rules).follow = follow
    if (walker.resolved !== null) this.#pushResolved(walker.resolved)
  }

  #pushResolved(target: ResolvedFollow): void {
    this.#walker.resolved = null
    this.#push(target.rules).follow = target
  }

  #push(rules: State): Level {
    const index = ++this.#top
    let level = this.#levels[index]
    if (level === undefined) this.#levels.push((level = new Level(rules)))
    this.#level = level
    level.container = NONE
    level.rules = rules
    level.uniform = undefined
    level.follow = null
    level.restore = null
    return level
  }

  #open(container: object, depth: number, rules: State): void {
    const walker = this.#walker
    const level = this.#push(rules)
    level.container = container
    this.#containers?.add(container)
    if (walker.childLeave !== null) {
      level.closing = walker.childLeave
      walker.childLeave = null
    }
    const array = Array.isArray(container)
    const uniform = this.#compiler.uniform(rules, array)
    level.uniform = uniform
    if (uniform === null || uniform?.pruned === true) {
      // no child has a state (prune): the container's keys are not read
      level.keys = null
      level.length = 0
    } else if (array) {
      level.keys = null
      level.length = container.length
    } else {
      const keys = Object.keys(container)
      level.keys = keys
      level.length = keys.length
    }
    level.index = 0
    level.parent = walker.childParent
    level.scope = walker.childScope
    level.depth = depth
  }

  #close(level: Level): void {
    if (level.container !== NONE) this.#containers?.delete(level.container)
    const top = --this.#top
    this.#level = top < 0 ? null : itemAt(this.#levels, top)
    if (level.restore !== null) {
      this.#walker.segs = level.restore
      this.#walker.depth = level.restoreDepth
    }
    if (level.closing !== null) this.#closing(level, level.closing)
  }

  #closing(level: Level, closing: ResolvedFollow | PendingLeave | WrittenRecording): void {
    level.closing = null
    if (isResolvedFollow(closing)) this.#closeResolved(level, closing)
    else this.#walker.leave(closing)
  }

  /** Visits the target of `follow` positions at its site's path (or replays what was recorded below it). */
  #visitResolved(level: Level, target: ResolvedFollow): void {
    const walker = this.#walker
    const walk = walker.followWalk
    /* v8 ignore next -- a walker answers a target only when it follows references */
    if (walk === null) return
    level.closing = target
    level.chain = null
    level.recording = false
    level.restoreBase = walk.base
    level.restoreBaseDepth = walk.baseDepth
    walk.base = target.written
    walk.baseDepth = target.depth
    const recorded = walk.recorded(target.value, target.rules)
    if (recorded !== undefined) {
      walker.replay(recorded, target)
      walk.nest(recorded, walker.segs, target)
      return
    }
    level.chain = target.chain
    for (let link = target.chain; link !== null; link = link.rest) this.#chains.add(link.node)
    level.recording = walk.start(target.value, target.rules, { depth: target.depth, written: target.written })
    walker.depth = target.depth
    walker.value = target.value
    walker.key = target.key
    walker.container = target.container
    walker.parent = target.parent
    walker.scope = target.scope
    walker.keep = false
    this.#after(walker.enter(target.rules))
  }

  #closeResolved(level: Level, target: ResolvedFollow): void {
    const walk = this.#walker.followWalk
    /* v8 ignore next -- only a walk that follows references opens such a level */
    if (walk === null) return
    for (let link = level.chain; link !== null; link = link.rest) this.#chains.delete(link.node)
    if (level.recording) walk.end(this.#walker.segs, target)
    walk.base = level.restoreBase
    walk.baseDepth = level.restoreBaseDepth
  }

  /** Visits a `$ref` target at its written path; the level stays open to restore the path after its subtree. */
  #visitFollow(level: Level, follow: FollowTarget | ResolvedFollow): void {
    const walker = this.#walker
    level.follow = null
    level.container = NONE
    level.index = 0
    level.length = 0
    if (isResolvedFollow(follow)) return this.#visitResolved(level, follow)
    level.restore = walker.segs
    level.restoreDepth = walker.depth
    walker.segs = pathCopy(follow.path)
    walker.depth = follow.path.length
    walker.value = follow.value
    walker.key = follow.key
    walker.container = follow.container
    walker.parent = follow.site
    walker.scope = follow.site.state
    walker.keep = true
    const descends = walker.enter(follow.rules)
    follow.site.target = walker.entered
    this.#after(descends)
  }
}

const pathCopy = (path: JsonPath): Segment[] => [...path]
