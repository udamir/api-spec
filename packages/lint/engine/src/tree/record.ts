// Record and replay of followed targets (design chapter 16 §16.5.4 point 4): the first visit of a (target object,
// state) pair records the visitor calls below it (the visitor list, the path relative to the site, the node and where
// it is written); a later visit of the same pair replays them under its own resolved path instead of walking the
// subtree again. The calls themselves run again on replay (a function sees every place, as in Spectral). Recordings
// nest: a target followed inside another is stored once, in its own recording, and linked from the outer one. This is
// the dereference's memo (one output object per target) expressed as states.

import type { JsonPath, Segment } from "@aspec/lint-core"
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

/** The recording of one followed target in progress. */
export class Recorder {
  readonly depth: number
  readonly target: object
  readonly state: State
  readonly entries: Entry[] = []

  constructor(depth: number, target: object, state: State) {
    this.depth = depth
    this.target = target
    this.state = state
  }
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
