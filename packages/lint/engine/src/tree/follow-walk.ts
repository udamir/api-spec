// The followed walk's state (design chapter 16 §16.5.4): the reference decisions of the document, where the nodes
// below a followed target are written (the target's written path and the depth of its site), and the recordings of
// followed targets. One per walk that follows references; the walker consults it at `$ref` objects of states with
// `follow` positions, the kernel when it visits and closes a followed target.

import type { JsonPath, Segment } from "@api-spec/lint-core"
import type { Frame } from "./frame.ts"
import { isObjectLike } from "@api-spec/lint-core"
import { isRefNode, References, type Chain, type ReferenceHost, type RefSite } from "./followed.ts"
import { Recorder, Recordings, writtenOf, type Call, type Entry, type RecordAt } from "./record.ts"
import type { Bound } from "./rules.ts"
import type { State } from "./state.ts"

/** How a walk follows references (`TreeRunInput.follow`). */
export interface FollowOptions {
  /** The document's `$ref` sites (for the stem graph); default: a scan of the walked data. */
  readonly sites?: () => Iterable<RefSite>
  /**
   * The entry document as written, when the walked data is a bundle with content of other files: followed positions
   * do not see the members the bundle hoisted into the entry's own objects (the resolved tree has none of them).
   */
  readonly entry?: unknown
  /** Replay recorded calls below a followed target visited again (default true). */
  readonly replay?: boolean
}

/** What the followed walk asks the kernel that drives it. */
export interface Driver {
  /** The object is the container of an open level (its dereference is in progress). */
  isOpen(value: object): boolean
  /** The `$ref` object is on the chain of an open followed target (its resolution is in progress). */
  isResolving(node: object): boolean
  /** Some `$ref`'s pointer reaches the object (`isOpen` is asked about it). */
  probe(value: object): void
  /** No object a `$ref` reaches is open and no followed target's chain is open. */
  isCalm(): boolean
}

/** A followed target to visit at its site's path, with the site's cursor. */
export interface ResolvedFollow {
  readonly value: unknown
  /** The `$ref` objects resolved to reach it (`Followed.chain`). */
  readonly chain: Chain | null
  /** Where the target is written. */
  readonly written: JsonPath
  readonly rules: State
  readonly key: Segment | undefined
  readonly container: unknown
  readonly parent: Frame | null
  readonly scope: number
  /** The path length of the site (the target continues its path). */
  readonly depth: number
}

/** Where a target is visited: its path length, and the key and container its own node takes there. */
export type TargetSite = Pick<ResolvedFollow, "depth" | "key" | "container">

/** A target recorded at its written place: the recording ends when the level of its children closes. */
export interface WrittenRecording {
  readonly site: TargetSite
}

/** Where the walk is at a target's written place: its path (the first `depth` segments). */
export interface WrittenAt {
  readonly segs: readonly Segment[]
  readonly depth: number
}

/** True for the target of `follow` positions (a kind's `$ref` target has no written path of its own). */
export const isResolvedFollow = (target: object): target is ResolvedFollow => "written" in target

/** The node a recorded call is replayed at (what the walker sets before its dispatch). */
export interface ReplayTarget {
  value: unknown
  key: Segment | undefined
  container: unknown
  scope: number
  segs: Segment[]
  depth: number
}

/** Where the nodes below followed targets are written, and their recordings. */
export class FollowWalk {
  readonly refs: References
  readonly replays: boolean
  /**
   * Targets are recorded (and replayed) at their written place too: not in a bundle with content of other files, whose
   * entry objects show followed and written positions different members (`hoisted`).
   */
  readonly #atWritten: boolean
  readonly #recordings = new Recordings()
  readonly #recorders: Recorder[] = []
  /** The recording in progress (the innermost followed target's). */
  recorder: Recorder | null = null
  /** The written path of the innermost followed target (null outside followed targets). */
  base: JsonPath | null = null
  /** The path length of its site. */
  baseDepth = 0
  /** Replays in progress: their calls are not recorded again. */
  replaying = 0
  /** The call being replayed (where its node is written). */
  replayCall: Call | null = null
  /** The kernel driving the walk: its open containers are the objects whose dereference is in progress. */
  #kernel: Driver | null = null
  /** The entry's own objects of the walked data and their counterparts in the entry (hoisted members filtered). */
  readonly #entry: Map<object, object> | undefined

  constructor(root: unknown, options: FollowOptions) {
    const sites = options.sites
    const host: ReferenceHost = {
      root,
      // the engine's kernel attaches itself before the walk
      /* v8 ignore next */
      active: (value) => this.#kernel?.isOpen(value) ?? false,
      /* v8 ignore next */
      resolving: (node) => this.#kernel?.isResolving(node) ?? false,
      /* v8 ignore next */
      probe: (value) => this.#kernel?.probe(value),
      /* v8 ignore next */
      calm: () => this.#kernel?.isCalm() ?? false,
      ...(sites === undefined ? {} : { sites }),
    }
    this.refs = new References(host)
    this.replays = options.replay !== false
    this.#entry = "entry" in options ? counterparts(root, options.entry) : undefined
    this.#atWritten = this.replays && this.#entry === undefined
  }

  /**
   * True when the walk records (or replays) an object of the written walk in a state of its own: a target of some
   * `$ref`, in a state a followed site can have, not below a followed target or in a replay.
   */
  recordsWritten(value: unknown, state: State): value is object {
    return (
      this.#atWritten &&
      state.followShared &&
      this.base === null &&
      this.replaying === 0 &&
      typeof value === "object" &&
      value !== null &&
      this.refs.isTarget(value)
    )
  }

  /** The recording the walk's calls go to: the one in progress, except during a replay (its calls are recorded). */
  get recording(): Recorder | null {
    return this.replaying === 0 ? this.recorder : null
  }

  /** True below a followed target (or while a call below one is replayed). */
  get inTarget(): boolean {
    return this.base !== null || this.replayCall !== null
  }

  /** The kernel that drives the walk (set before the walk). */
  drivenBy(kernel: Driver): void {
    this.#kernel = kernel
  }

  /**
   * True when the member `key` of `container` is one the bundle hoisted into the entry's own structure (not below a
   * followed target): the resolved tree does not have it.
   */
  hoisted(container: unknown, key: Segment | undefined): boolean {
    const entry = this.#entry
    if (entry === undefined || this.base !== null || typeof container !== "object" || container === null) return false
    const own = entry.get(container)
    return own !== undefined && key !== undefined && !Object.hasOwn(own, key)
  }

  /** Where the node at a path (its first `depth` segments) is written. */
  writtenPath(segs: readonly Segment[], depth: number): JsonPath {
    if (this.replayCall !== null) return writtenOf(this.replayCall)
    const base = this.base
    if (base === null) return segs.slice(0, depth)
    return [...base, ...segs.slice(this.baseDepth, depth)]
  }

  /** Records a dispatch of the walk below a followed target. */
  record(recorder: Recorder, list: readonly Bound[], at: ReplayTarget): void {
    const call: Call = {
      list,
      rel: at.segs.slice(recorder.depth, at.depth),
      value: at.value,
      key: at.key,
      container: at.container,
      scope: at.scope,
      // at a target's written place, the node is written where the walk is
      base: this.base ?? recorder.written,
      from: this.base === null ? 0 : this.baseDepth - recorder.depth,
    }
    recorder.entries.push(call)
  }

  /** The recording of a target visited before with the same state, else undefined. */
  recorded(target: unknown, state: State): readonly Entry[] | undefined {
    if (!this.replays || typeof target !== "object" || target === null) return undefined
    return this.#recordings.get(target, state)
  }

  /** Starts recording a target at its written place (`recordsWritten`) for the state a followed site has there. */
  startWritten(value: object, followed: State, at: WrittenAt, followedOnly: boolean): boolean {
    return this.start(value, followed, { depth: at.depth, written: at.segs.slice(0, at.depth), followedOnly })
  }

  /** Starts recording the calls below a target (an object). */
  start(target: unknown, state: State, at: RecordAt): boolean {
    if (!this.replays || typeof target !== "object" || target === null) return false
    const recorder = new Recorder(target, state, at)
    if (this.recorder !== null) this.#recorders.push(this.recorder)
    this.recorder = recorder
    return true
  }

  /** Ends the recording of the innermost target: stored, and linked from the recording around it. */
  end(segs: readonly Segment[], site: TargetSite): void {
    const done = this.recorder
    /* v8 ignore next -- the kernel ends only recordings it started */
    if (done === null) return
    this.#recordings.set(done.target, done.state, done.entries)
    const outer = this.#recorders.pop() ?? null
    this.recorder = outer
    this.nest(done.entries, segs, site)
  }

  /** Links a target's recording from the recording in progress, at its site (its path length, key and container). */
  nest(entries: readonly Entry[], segs: readonly Segment[], site: TargetSite): void {
    const outer = this.recorder
    if (outer === null || this.replaying > 0 || entries.length === 0) return
    outer.entries.push({
      sub: entries,
      rel: segs.slice(outer.depth, site.depth),
      key: site.key,
      container: site.container,
    })
  }
}

/** The objects of `data` written at the same place in `entry` (not below a `$ref` of the entry), with the entry's. */
const counterparts = (data: unknown, entry: unknown): Map<object, object> => {
  const map = new Map<object, object>()
  const stack: [unknown, unknown][] = [[data, entry]]
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const [value, own] = item
    if (!isObjectLike(value) || !isObjectLike(own) || isRefNode(own) || map.has(value)) continue
    map.set(value, own)
    for (const key of Object.keys(own)) stack.push([Reflect.get(value, key), Reflect.get(own, key)])
  }
  return map
}
