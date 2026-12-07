// The compiler (design chapter 16 §16.5.1): one program per (rule list, kind tree), built lazily. It indexes the kind
// and `ref` visitors of the rules by kind and label, collects the rules' path trees for the tree's family, and creates
// states on first use, memoized per (kind-tree position, path-tree positions), so recursive trees and `"/**"` stay
// finite. Kind trees resolve exact-wins; path trees merge (json-crawl precedence per tree).

import type { TreeRule } from "@api-spec/lint-core"
import { childPosition, type TreeNode, type EngineTree } from "@api-spec/lint-kinds"
import {
  childPositions,
  namedKeys,
  namedPathKeys,
  NO_POSITIONS,
  positionOrder,
  positionsKey,
  writtenPosition,
  type Position,
} from "./paths.ts"
import { applies, isStable, kindTargets, targetNames, type Bound, type RuleRt } from "./rules.ts"
import { deadPositions } from "./reach.ts"
import { NO_BOUND, State, type StateHost } from "./state.ts"

const NO_DEAD: ReadonlySet<TreeNode> = new Set()

/** The positions a program's walk skips: none unless it is pruned. */
const deadOf = (tree: EngineTree, prune: boolean, targets: ReadonlySet<string>): ReadonlySet<TreeNode> =>
  prune ? deadPositions(tree, targets) : NO_DEAD

/** Kind ids per program are below this bound (a `once` set is a byte per kind id). */
const MAX_KINDS = 1024

/** Above this many states the program names the rules whose `"/**"` trees multiply them (TR-26). */
export const STATE_LIMIT = 20_000

const DYNAMIC_LABELS: readonly (readonly [number, readonly string[]])[] = [
  [1, ["Enum"]],
  [2, ["Input"]],
  [4, ["Output"]],
  [6, ["Service"]],
]

/** The labels of a slot: the position's, then `Enum`, `Input`/`Output` by scope, `Service`. */
const slotLabels = (state: State, slot: number): readonly string[] => {
  if (slot === 0) return state.labels
  const labels = [...state.labels]
  if (slot % 2 === 1) labels.push("Enum")
  const scope = (slot % 6) >> 1
  if (scope === 1) labels.push("Input")
  if (scope === 2) labels.push("Output")
  if (slot >= 6) labels.push("Service")
  return labels
}

/** Every label a state's nodes can carry. */
const possibleLabels = (state: State): readonly string[] => [
  ...state.labels,
  ...DYNAMIC_LABELS.filter(([bit]) =>
    bit === 1 ? state.enumLike : bit === 6 ? state.tagService : state.ioByScope,
  ).flatMap(([, labels]) => labels),
]

/** Adds visitors not in the list yet: one call per (rule, visitor) at a node. */
const addOnce = (list: Bound[], bound: readonly Bound[]): void => {
  for (const b of bound) if (!list.some((x) => x.rule === b.rule && x.visit === b.visit)) list.push(b)
}

export class Compiler implements StateHost {
  readonly tree: EngineTree
  readonly rules: readonly RuleRt[]
  readonly root: State
  /** States created so far (a measure of the program's size). */
  stateCount = 0
  /** Some rule's path trees follow `$ref`s (`follow: "resolved"`): only then does a run follow references. */
  readonly follows: boolean
  readonly #visitors = new Map<string, Bound[]>()
  readonly #refs = new Map<string, Bound[]>()
  readonly #leaves = new Map<string, Bound[]>()
  readonly #kindIds = new Map<string, number>()
  readonly #states = new Map<TreeNode | undefined, Map<string, State>>()

  /** Positions the walk skips (`prune`): none of the program's targets can be at or below them. */
  readonly #dead: ReadonlySet<TreeNode>

  constructor(rules: readonly TreeRule[], tree: EngineTree, options: { readonly prune?: boolean } = {}) {
    this.tree = tree
    const runs: RuleRt[] = []
    const roots: Position[] = []
    for (const ir of rules) if (applies(ir, tree.family, tree.version)) this.#addRule(ir, runs, roots)
    this.rules = runs
    this.follows = roots.some((root) => root.follow)
    this.#dead = deadOf(tree, options.prune === true, this.#targets())
    this.root = this.state(tree.root, roots)
  }

  /** A rule of the program: its runtime record, its kind visitors indexed, its path trees as root positions. */
  #addRule(ir: TreeRule, runs: RuleRt[], roots: Position[]): void {
    const def = ir.rule
    const family = this.tree.family
    const once = def.once === false || def.kinds === undefined ? undefined : new Uint8Array(MAX_KINDS)
    const rule: RuleRt = { ir, def, index: runs.length, targets: targetNames(def), once }
    runs.push(rule)
    this.#index(rule)
    const paths = def.paths?.[family]
    const follow = def.follow === "resolved"
    if (paths !== undefined) roots.push({ tree: paths, deep: false, rule, follow })
    for (const root of ir.roots?.[family] ?? []) roots.push({ tree: root, deep: false, rule, follow })
  }

  /** A pruned program's walk skips a dead position without path positions. */
  #skips(struct: TreeNode | undefined, positions: readonly Position[]): boolean {
    return positions.length === 0 && struct !== undefined && this.#dead.has(struct)
  }

  /** Every kind or label some rule visits (kind, `ref` and `leave` visitors). */
  #targets(): ReadonlySet<string> {
    return new Set([...this.#visitors.keys(), ...this.#refs.keys(), ...this.#leaves.keys()])
  }

  #index(rule: RuleRt): void {
    for (const [kind, visit] of kindTargets(rule.def)) this.#add(this.#visitors, kind, { visit, rule, call: "visit" })
    const ref = rule.def.ref
    if (ref !== undefined)
      for (const kind of rule.targets) this.#add(this.#refs, kind, { visit: ref, rule, call: "ref" })
    const leave = rule.def.leave
    if (leave !== undefined)
      for (const kind of rule.targets) this.#add(this.#leaves, kind, { visit: leave, rule, call: "leave" })
  }

  #add(index: Map<string, Bound[]>, kind: string, b: Pick<Bound, "visit" | "rule" | "call">): void {
    let list = index.get(kind)
    if (list === undefined) index.set(kind, (list = []))
    if (!list.some((x) => x.rule === b.rule && x.visit === b.visit))
      list.push({ ...b, byKind: true, when: b.rule.def.when, kinds: undefined, stable: false })
  }

  kindId(kind: string): number {
    let id = this.#kindIds.get(kind)
    if (id === undefined) this.#kindIds.set(kind, (id = this.#kindIds.size))
    return id
  }

  /** The state of a kind-tree position and path positions (created on first use). */
  state(struct: TreeNode | undefined, positions: readonly Position[]): State {
    let byPositions = this.#states.get(struct)
    if (byPositions === undefined) this.#states.set(struct, (byPositions = new Map<string, State>()))
    const key = positionsKey(positions)
    let state = byPositions.get(key)
    if (state === undefined) {
      state = this.#create(struct, positions)
      byPositions.set(key, state)
    }
    return state
  }

  #create(struct: TreeNode | undefined, positions: readonly Position[]): State {
    const kind = struct?.kind ?? ""
    const refKind = kind === "" ? "" : `${this.tree.prefix}:Reference`
    const state = new State({
      struct,
      positions,
      kindId: kind === "" ? -1 : this.kindId(kind),
      refKind,
      refKindId: refKind === "" ? -1 : this.kindId(refKind),
      pathVisitors: pathVisitors(positions),
      host: this,
    })
    this.stateCount++
    state.pruned = this.#skips(struct, positions)
    if (kind !== "") this.#registerOnce(state)
    if (kind !== "" && this.#leaves.size > 0)
      state.leaves = [kind, ...possibleLabels(state)].some((n) => this.#leaves.has(n))
    return state
  }

  /** Adds the state's kind to the `once` set of every rule that targets its kind or one of its labels. */
  #registerOnce(state: State): void {
    const names = [state.kind, ...possibleLabels(state)]
    for (const rule of this.rules)
      if (rule.once !== undefined && names.some((name) => rule.targets.has(name)) && state.kindId < MAX_KINDS)
        rule.once[state.kindId] = 1
  }

  /** `StateHost`: labels and kind visitors of a slot, then the path visitors. */
  slot(state: State, slot: number): { labels: readonly string[]; visitors: readonly Bound[] } {
    const labels = slotLabels(state, slot)
    const list: Bound[] = []
    addOnce(list, this.#visitors.get(state.kind) ?? NO_BOUND)
    for (const label of labels) addOnce(list, this.#visitors.get(label) ?? NO_BOUND)
    list.push(...state.pathVisitors)
    return { labels, visitors: list.length === 0 ? NO_BOUND : list }
  }

  /** `StateHost`: the `leave` visitors of a label slot (kind, then label targets). */
  leaveSlot(state: State, slot: number): readonly Bound[] {
    const list: Bound[] = []
    addOnce(list, this.#leaves.get(state.kind) ?? NO_BOUND)
    for (const label of slotLabels(state, slot)) addOnce(list, this.#leaves.get(label) ?? NO_BOUND)
    return list
  }

  /** `StateHost`: at a `$ref` site, the reference kind's and role labels' visitors, `ref` visitors, path visitors. */
  siteVisitors(state: State): readonly Bound[] {
    const list: Bound[] = []
    addOnce(list, this.#visitors.get(state.refKind) ?? NO_BOUND)
    for (const label of state.refLabels) addOnce(list, this.#visitors.get(label) ?? NO_BOUND)
    for (const name of [state.kind, ...state.labels]) addOnce(list, this.#refs.get(name) ?? NO_BOUND)
    list.push(...state.pathVisitors)
    return list.length === 0 ? NO_BOUND : list
  }

  /**
   * The state of child `key` (null: no position and no path rule, the walk skips it). Keys no exact or prefix key of
   * the state names share one state, so a map with thousands of keys costs one compile and one `Set` lookup per child.
   */
  resolve(parent: State, key: string | number): State | null {
    const special = (parent.special ??= specialKeys(parent))
    if (typeof key === "number") return special.indexes ? this.#named(parent, `#${key}`, key) : this.#item(parent, key)
    if (special.keys.has(key) || hasPrefix(special.prefixes, key)) return this.#named(parent, key, key)
    if (parent.anyChild === undefined) parent.anyChild = this.child(parent, key)
    return parent.anyChild
  }

  /**
   * The state of every child of a container (an array when `array`) of `parent`, when no key of it is special and the
   * shared child is known (resolved once with `resolve`); undefined otherwise: the walk resolves each key.
   */
  uniform(parent: State, array: boolean): State | null | undefined {
    const special = (parent.special ??= specialKeys(parent))
    if (array) return special.indexes ? undefined : parent.itemChild
    return special.uniform ? parent.anyChild : undefined
  }

  #item(parent: State, key: number): State | null {
    if (parent.itemChild === undefined) parent.itemChild = this.child(parent, key)
    return parent.itemChild
  }

  #named(parent: State, cacheKey: string, key: string | number): State | null {
    let child = parent.children.get(cacheKey)
    if (child === undefined) parent.children.set(cacheKey, (child = this.child(parent, key)))
    return child
  }

  /** The state of child `key`: the exact-wins kind-tree child and the merged path positions. */
  child(parent: State, key: string | number): State | null {
    const struct = parent.struct === undefined ? undefined : childPosition(parent.struct, key)
    const positions = childPositions(parent.positions, key)
    if (struct === undefined && positions === undefined) return null
    return this.state(struct, positions ?? NO_POSITIONS)
  }

  /** The state of a value at a value-dependent position (`select`, then `onArray`); null when it is no position. */
  settle(state: State, value: unknown, container: unknown): State | null {
    let settled: State | null = state
    const select = state.struct?.select
    if (select !== undefined) {
      const picked = select(value, container)
      let next = state.selects.get(picked)
      if (next === undefined) state.selects.set(picked, (next = this.#picked(picked, state.positions)))
      settled = next
    }
    const onArray = settled?.struct?.onArray
    if (settled === null || onArray === undefined || !Array.isArray(value)) return settled
    return (settled.arrayState ??= this.state(onArray, settled.positions))
  }

  #picked(picked: TreeNode | undefined, positions: readonly Position[]): State | null {
    if (picked === undefined) return positions.length === 0 ? null : this.state(undefined, positions)
    return this.state(picked, positions)
  }

  /** The same path positions without the kind-tree position (null without path positions). */
  pathOnly(state: State): State | null {
    if (state.pathState === undefined)
      state.pathState = state.positions.length === 0 ? null : this.state(undefined, state.positions)
    return state.pathState
  }

  /** The state without its `follow` positions (what sees a `$ref` object as written); null when nothing is left. */
  writtenPart(state: State): State | null {
    if (state.writtenState === undefined)
      state.writtenState = this.#part(
        state.struct,
        state.positions.filter((p) => !p.follow),
      )
    return state.writtenState
  }

  /** The `follow` positions of a state alone (what continues into the target of a `$ref`). */
  followPart(state: State): State {
    state.followState ??= this.state(
      undefined,
      state.positions.filter((p) => p.follow),
    )
    return state.followState
  }

  /** The state with its `follow` positions as written ones (raw data of the resolved tree below). */
  asWritten(state: State): State {
    state.rawState ??= this.state(state.struct, state.positions.map(writtenPosition))
    return state.rawState
  }

  #part(struct: TreeNode | undefined, positions: readonly Position[]): State | null {
    return struct === undefined && positions.length === 0 ? null : this.state(struct, positions)
  }

  /** The state of a reference target outside every known position: the base position, no path positions. */
  baseOf(state: State): State {
    return (state.baseState ??= this.state(state.struct?.base ?? state.struct, NO_POSITIONS))
  }
}

const pathVisitors = (positions: readonly Position[]): readonly Bound[] => {
  const list: Bound[] = []
  for (const p of positions.toSorted(positionOrder)) {
    const visit = p.tree.visit
    if (visit !== undefined && !list.some((b) => b.rule === p.rule && b.visit === visit))
      list.push({
        rule: p.rule,
        visit,
        byKind: false,
        when: p.tree.when,
        kinds: kindsFilter(p.tree.kinds),
        call: "visit",
        stable: isStable(p.tree.when),
      })
  }
  return list.length === 0 ? NO_BOUND : list
}

const kindsFilter = (kinds: readonly string[] | undefined): ReadonlySet<string> | undefined =>
  kinds === undefined ? undefined : new Set(kinds)

const specialKeys = (state: State): NonNullable<State["special"]> => {
  const keys = new Set<string>()
  const prefixes = new Set<string>()
  let indexes = false
  if (state.struct !== undefined) indexes = namedKeys(state.struct, keys, prefixes) || indexes
  for (const p of state.positions) indexes = namedPathKeys(p.tree, keys, prefixes) || indexes
  return { keys, prefixes: [...prefixes], indexes, uniform: keys.size === 0 && prefixes.size === 0 }
}

const hasPrefix = (prefixes: readonly string[], key: string): boolean => {
  for (const prefix of prefixes) if (key.startsWith(prefix)) return true
  return false
}
