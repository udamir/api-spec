// One walk of a document through the automaton: pre-order, document order (array indexes, then `for...in` order of
// own keys, which is `Object.keys` order), pruned where no expression can match below.

import { isObject, isObjectLike, itemAt, type JsonObject, type JsonPath, type Segment } from "@api-spec/lint-core"
import type { Accept, DynamicStep, State } from "./automaton.ts"
import { plusPath } from "./field-path.ts"
import { member } from "./js-ops.ts"
import { sliceMatches } from "./slice.ts"
import type { FilterProgram, FilterScope, MatchHandler, RunOptions } from "./types.ts"
import { childZone, type Zone, zoneApplies, zoneKeys } from "./zones.ts"

/** A match recorded below a shared node (path relative to it), or a link to a nested recording. */
type Entry =
  | { readonly kind: "match"; readonly accept: Accept; readonly rel: JsonPath; readonly value: unknown }
  | { readonly kind: "sub"; readonly entries: readonly Entry[]; readonly rel: JsonPath }

type Container = unknown[] | JsonObject

interface Recorder {
  readonly depth: number
  readonly entries: Entry[]
  valid: boolean
}

/**
 * Applies `^` and `~` to a match at `depth`: the delivered path (a fresh array) and value, or `undefined` when `^`
 * climbs above the root. `keys[d]` is the key and `values[d + 1]` the value at depth `d + 1`; `values[0]` is the root.
 */
export const matchOutput = (
  accept: Accept,
  keys: readonly Segment[],
  values: readonly unknown[],
  depth: number,
): { readonly path: Segment[]; readonly value: unknown } | undefined => {
  const length = depth - accept.up
  if (length < 0) return undefined
  const path = keys.slice(0, length)
  const value = accept.key ? keys[length - 1] : values[length]
  return { path: accept.stringPath ? plusPath(path) : path, value }
}

export interface WalkOptions extends RunOptions {
  /** Some filter reads `@parent`, `@parentProperty` or `@path`: shared-subtree replay is off. */
  readonly contextual: boolean
  readonly zone: Zone | undefined
}

/** `value.length` of an ancestor (a container); NaN, which matches nothing, when it has none. */
const lengthOf = (value: unknown): number => Number(member(value, "length"))

/** The walk state; it is also the filter scope, so evaluating a filter allocates nothing. */
export class Walk implements FilterScope {
  value: unknown
  key: Segment | null = null
  visited = 0
  replayed = 0
  private depth = 0
  private readonly keys: Segment[] = []
  private readonly values: unknown[]
  private readonly recorders: Recorder[] = []
  private readonly memo = new WeakMap<object, Map<number, readonly Entry[]>>()
  private readonly ancestors: Set<object> | undefined
  private readonly shared: ((node: object) => boolean) | undefined
  /** nimma's traversal zone of the node at each depth, `null` where the walk is unrestricted. */
  private readonly zones: (Zone | null)[]
  private readonly frozen: ((node: object) => boolean) | undefined
  private readonly onMatch: MatchHandler
  readonly root: unknown
  readonly test = (step: DynamicStep, key: Segment): boolean => this.testStep(step, key)

  constructor(root: unknown, onMatch: MatchHandler, options: WalkOptions) {
    this.root = root
    this.onMatch = onMatch
    this.values = [root]
    this.ancestors = options.circular === true ? new Set() : undefined
    this.shared = options.contextual ? undefined : options.shared
    this.frozen = options.frozen
    this.zones = [options.zone !== undefined && zoneApplies(root, options.frozen) ? options.zone : null]
  }

  ancestor(levels: number): unknown {
    return this.depth >= levels ? this.values[this.depth - levels] : undefined
  }

  ancestorKey(levels: number): Segment | undefined {
    return this.depth > levels ? this.keys[this.depth - levels - 1] : undefined
  }

  path(): JsonPath {
    return this.keys.slice(0, this.depth)
  }

  private testStep(step: DynamicStep, key: Segment): boolean {
    if (step.kind === "filter") return this.testFilter(step.program, key)
    if (typeof key !== "number" || step.slice.rule === "none") return false
    const lengthAt = step.slice.lengthAt
    return sliceMatches(step.slice, key, lengthOf(this.values[lengthAt < 0 ? this.depth - 1 : lengthAt]))
  }

  private testFilter(program: FilterProgram, key: Segment): boolean {
    if (program.keyEq !== undefined && key !== program.keyEq) return false
    if (program.objectOnly && !isObjectLike(this.value)) return false
    return program.run(this)
  }

  private passesFinals(accept: Accept, depth: number): boolean {
    this.depth = depth
    this.value = this.values[depth]
    this.key = itemAt(this.keys, depth - 1)
    return accept.finals.every((program) => program.run(this))
  }

  private emit(accept: Accept, depth: number): void {
    if (accept.finals.length > 0 && !this.passesFinals(accept, depth)) return
    const output = matchOutput(accept, this.keys, this.values, depth)
    if (output === undefined) return
    this.record(accept, depth - accept.up, output.value)
    this.onMatch(accept.expression, output.path, output.value, false)
  }

  private record(accept: Accept, length: number, value: unknown): void {
    const top = this.recorders.at(-1)
    if (top === undefined) return
    if (accept.key ? length <= top.depth : length < top.depth) top.valid = false
    else top.entries.push({ kind: "match", accept, rel: this.keys.slice(top.depth, length), value })
  }

  /** Visits the node at `depth`, whose key, value and zone are on the stacks, in state `state`. */
  visit(state: State, depth: number): void {
    this.visited++
    for (const accept of state.accepts) this.emit(accept, depth)
    const value = this.values[depth]
    if (!state.hasOut) return
    if (Array.isArray(value)) this.enter(value, state, depth)
    else if (isObject(value)) this.enter(value, state, depth)
  }

  private enter(value: Container, state: State, depth: number): void {
    if (this.shared?.(value) === true) this.visitShared(value, state, depth)
    else this.children(value, state, depth)
  }

  private child(key: Segment, value: unknown, state: State, depth: number): void {
    const next = depth + 1
    const zone = itemAt(this.zones, depth)
    this.keys[depth] = key
    this.values[next] = value
    this.zones[next] = zone === null ? null : childZone(zone, String(key), value, this.frozen)
    this.depth = next
    this.value = value
    this.key = key
    this.visit(state.next(key, this.test), next)
  }

  private children(value: Container, state: State, depth: number): void {
    const ancestors = this.ancestors
    if (ancestors?.has(value) === true) return this.truncated()
    ancestors?.add(value)
    if (Array.isArray(value)) for (let i = 0; i < value.length; i++) this.child(i, value[i], state, depth)
    else this.members(value, state, depth)
    ancestors?.delete(value)
  }

  /** Object members in document order, or in zone order inside a nimma traversal zone. */
  private members(value: JsonObject, state: State, depth: number): void {
    const zone = itemAt(this.zones, depth)
    if (zone !== null) for (const key of zoneKeys(zone, value)) this.child(key, value[key], state, depth)
    else for (const key of Object.keys(value)) this.child(key, value[key], state, depth)
  }

  /** The cycle guard cut the walk: recordings in progress are incomplete. */
  private truncated(): void {
    for (const recorder of this.recorders) recorder.valid = false
  }

  private visitShared(value: Container, state: State, depth: number): void {
    const outer = this.recorders.at(-1)
    const hit = this.memo.get(value)?.get(state.id)
    if (hit !== undefined) {
      outer?.entries.push({ kind: "sub", entries: hit, rel: this.keys.slice(outer.depth, depth) })
      this.replay(hit, this.keys.slice(0, depth))
      return
    }
    const recorder: Recorder = { depth, entries: [], valid: true }
    this.recorders.push(recorder)
    this.children(value, state, depth)
    this.recorders.pop()
    if (!recorder.valid) {
      if (outer !== undefined) outer.valid = false
      return
    }
    let byState = this.memo.get(value)
    if (byState === undefined) this.memo.set(value, (byState = new Map<number, readonly Entry[]>()))
    byState.set(state.id, recorder.entries)
    outer?.entries.push({ kind: "sub", entries: recorder.entries, rel: this.keys.slice(outer.depth, depth) })
  }

  private replay(entries: readonly Entry[], base: JsonPath): void {
    for (const entry of entries) {
      const path = [...base, ...entry.rel]
      if (entry.kind === "sub") this.replay(entry.entries, path)
      else {
        this.replayed++
        this.onMatch(entry.accept.expression, entry.accept.stringPath ? plusPath(path) : path, entry.value, true)
      }
    }
  }
}
