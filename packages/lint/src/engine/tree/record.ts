// Record and replay of followed targets (design chapter 16 §16.5.4 point 4): the first visit of a (target object,
// state) pair records the visitor calls below it (the visitor list, the path relative to the site, the node and where
// it is written); a later visit of the same pair replays them under its own resolved path instead of walking the
// subtree again. The first visit may be the target's written place, when its state there is one a followed site can
// have (`State.followShared`): the written place and every followed site then make the same calls, and whichever comes
// first records them. The calls themselves run again on replay (a function sees every place, as in Spectral).
// Recordings nest: a target followed inside another is stored once, in its own recording, and linked from the outer
// one. This is the dereference's memo (one output object per target) expressed as states.

import type { JsonPath, Segment } from "../../core/index.ts"
import type { Bound } from "./rules.ts"
import type { State } from "./state.ts"

/** One dispatch below a followed target. */
export interface Call {
  readonly list: readonly Bound[]
  /** The path below the site. */
  readonly rel: readonly Segment[]
  readonly value: unknown
  readonly key: Segment | undefined
  readonly container: unknown
  readonly scope: number
  /** The written path of the innermost followed target at the call (the node is written below it). */
  readonly base: JsonPath
  /** Where in `rel` the members below that target start. */
  readonly from: number
}

/** Where a recorded call's node is written: its target's written path and the members below the target. */
export const writtenOf = (call: Call): JsonPath => [...call.base, ...call.rel.slice(call.from)]

/** A nested followed target: its own recording, at a path below the site, with its site's key and container. */
export interface Nested {
  readonly sub: readonly Entry[]
  readonly rel: readonly Segment[]
  readonly key: Segment | undefined
  readonly container: unknown
}

export type Entry = Call | Nested

export const isNested = (entry: Entry): entry is Nested => "sub" in entry

const UNFILTERED = new WeakMap<Bound, Bound>()

/** A bound visitor without its (stable) filter: what a replay calls where the filter held when recorded. */
const unfiltered = (b: Bound): Bound => {
  let copy = UNFILTERED.get(b)
  if (copy === undefined) UNFILTERED.set(b, (copy = { ...b, when: undefined }))
  return copy
}

/** The recording of one target in progress (at a followed site or at its written place). */
export class Recorder {
  readonly depth: number
  readonly target: object
  readonly state: State
  /** Where the target is written. */
  readonly written: JsonPath
  /** Only the calls of `follow: "resolved"` rules are recorded (a written place whose state has other rules too). */
  readonly followedOnly: boolean
  readonly entries: Entry[] = []

  constructor(target: object, state: State, at: RecordAt) {
    this.depth = at.depth
    this.target = target
    this.state = state
    this.written = at.written
    this.followedOnly = at.followedOnly === true
  }
}

/** Where a recording starts: the path length of the target's site, where it is written, which calls it keeps. */
export interface RecordAt {
  readonly depth: number
  readonly written: JsonPath
  readonly followedOnly?: boolean
}

/**
 * What a recording keeps of a visitor called (or filtered out) below its target: the visitor, or without its stable
 * filter where that held (not at the target itself, whose key changes with the site), or nothing.
 */
export const keptBound = (b: Bound, called: boolean, recorder: Recorder, atTarget: boolean): Bound | undefined => {
  if (recorder.followedOnly && b.rule.def.follow !== "resolved") return undefined
  if (!b.stable || atTarget) return b
  return called ? unfiltered(b) : undefined
}

/** The finished recordings of one walk, per (target object, state). */
export class Recordings {
  readonly #byTarget = new WeakMap<object, Map<State, readonly Entry[]>>()

  get(target: object, state: State): readonly Entry[] | undefined {
    return this.#byTarget.get(target)?.get(state)
  }

  set(target: object, state: State, entries: readonly Entry[]): void {
    let byState = this.#byTarget.get(target)
    if (byState === undefined) this.#byTarget.set(target, (byState = new Map<State, readonly Entry[]>()))
    byState.set(state, entries)
  }
}
