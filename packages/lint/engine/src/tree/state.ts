// A state of the compiled program (design chapter 16 §16.5.1): one kind-tree position times one set of path-tree
// positions, created on first use and shared by every document. It precomputes what the walk needs at its nodes: the
// kind, scope and reference handling of the position, the labels and visitor lists per label slot (value- and
// scope-dependent labels), the visitors at a `$ref` site, and its children's states (filled in by the compiler).

import type { DynamicLabels, TreeMeta, TreeNode, PropertyRule } from "@api-spec/lint-kinds"
import type { Position } from "./paths.ts"
import { inert, memberPositions } from "./reach.ts"
import type { Bound } from "./rules.ts"

/** Scope operation codes (`@api-spec/lint-kinds` `SCOPE_OP`). */
export const SCOPE_CODES: Readonly<Record<string, number>> = {
  inherit: 0,
  input: 1,
  output: 2,
  none: 3,
  invert: 4,
  flip: 5,
  action: 6,
}

const NO_PROPS: PropertyRule = { name: "none", type: "none", required: "none", deprecatable: false, pathKey: false }
export const NO_BOUND: readonly Bound[] = []
const NO_LABELS: readonly string[] = []

/** The property sources of a position, every member set. */
export const propertyRule = (node: TreeNode | undefined): PropertyRule => {
  if (node === undefined) return NO_PROPS
  const props = node.props
  return {
    name: props?.name ?? "none",
    type: props?.type ?? "none",
    required: props?.required ?? "none",
    deprecatable: props?.deprecated === true,
    pathKey: node.pathKey === true,
  }
}

/** What a state's lazily built members are computed by (the compiler). */
export interface StateHost {
  /** The labels and the kind and label visitors of a label slot. */
  slot(state: State, slot: number): { labels: readonly string[]; visitors: readonly Bound[] }
  /** The visitors at a `$ref` site of the state's position. */
  siteVisitors(state: State): readonly Bound[]
  /** The `leave` visitors of a label slot. */
  leaveSlot(state: State, slot: number): readonly Bound[]
}

export class State {
  readonly struct: TreeNode | undefined
  readonly positions: readonly Position[]
  readonly kind: string
  readonly kindId: number
  readonly refKind: string
  readonly refKindId: number
  readonly scopeOp: number
  readonly scopeFree: boolean
  readonly deref: boolean
  readonly refSiblings: boolean
  readonly primitive: boolean
  readonly enumLike: boolean
  readonly ioByScope: boolean
  readonly tagService: boolean
  readonly labels: readonly string[]
  readonly refLabels: readonly string[]
  readonly props: PropertyRule
  /** `select`, `onArray` or `follow` positions: the state of a value is settled first. */
  readonly dynamic: boolean
  /** No child can be a node or carry a visitor: the walk does not descend. */
  readonly leaf: boolean
  /** Some position follows `$ref`s (`follow: "resolved"`): the walk splits at a `$ref` object. */
  readonly follows: boolean
  /**
   * Path positions only, and every position of a `follow: "resolved"` rule follows: below an object, those rules make
   * the calls a followed site in the state's follow part (`Compiler.followPart`) makes, so its written place and every
   * followed site can share one recording (the other rules' calls are left out of it).
   */
  readonly followShared: boolean
  /** The path visitors at this position (one per rule and visitor). */
  readonly pathVisitors: readonly Bound[]
  readonly host: StateHost
  /** Labels and visitors per label slot (enum, scope, tag service), built on first use. */
  readonly slotLabels: (readonly string[] | undefined)[] = []
  readonly slotVisitors: (readonly Bound[] | undefined)[] = []
  readonly slotLeaves: (readonly Bound[] | undefined)[] = []
  /** The walk skips nodes of this state (set by the compiler of a pruned program). */
  pruned = false
  /** Some rule has `leave` visitors for the position's kind or one of its labels (set by the compiler). */
  leaves = false
  #siteVisitors: readonly Bound[] | undefined = undefined
  // children, built on first use by the compiler
  readonly children = new Map<string, State | null>()
  special:
    | {
        readonly keys: ReadonlySet<string>
        readonly prefixes: readonly string[]
        readonly indexes: boolean
        /** No exact or prefix key: every string key resolves to `anyChild`. */
        readonly uniform: boolean
      }
    | undefined = undefined
  anyChild: State | null | undefined = undefined
  itemChild: State | null | undefined = undefined
  readonly selects = new Map<TreeNode | undefined, State | null>()
  arrayState: State | undefined = undefined
  pathState: State | null | undefined = undefined
  baseState: State | undefined = undefined
  writtenState: State | null | undefined = undefined
  followState: State | undefined = undefined
  rawState: State | undefined = undefined

  constructor(init: StateInit) {
    const struct = init.struct
    const meta: TreeMeta = struct ?? NO_META
    const dynamic = meta.dynamicLabels ?? NO_DYNAMIC
    this.struct = struct
    this.positions = init.positions
    this.kind = meta.kind ?? ""
    this.kindId = init.kindId
    this.refKind = init.refKind
    this.refKindId = init.refKindId
    this.scopeOp = scopeCode(meta.scope)
    this.scopeFree = meta.scopeFree === true
    this.deref = meta.deref !== false
    this.refSiblings = meta.refSiblings === true
    this.primitive = meta.primitive === true
    this.enumLike = dynamic.enumLike === true
    this.ioByScope = dynamic.ioByScope === true
    this.tagService = dynamic.tagService === true
    this.labels = meta.labels ?? NO_LABELS
    this.refLabels = meta.refLabels ?? NO_LABELS
    this.props = propertyRule(struct)
    this.follows = init.positions.some((p) => p.follow)
    this.followShared = struct === undefined && this.follows && followsAll(init.positions)
    this.dynamic = meta.select !== undefined || meta.onArray !== undefined || this.follows
    this.leaf = isLeaf(struct, init.positions, this.dynamic)
    this.pathVisitors = init.pathVisitors
    this.host = init.host
  }

  /** Labels of a node of this state in a label slot. */
  labelsAt(slot: number): readonly string[] {
    return this.slotLabels[slot] ?? this.#fill(slot).labels
  }

  /** Kind, label and path visitors of a node of this state in a label slot. */
  visitorsAt(slot: number): readonly Bound[] {
    return this.slotVisitors[slot] ?? this.#fill(slot).visitors
  }

  /** `leave` visitors of a node of this state in a label slot. */
  leavesAt(slot: number): readonly Bound[] {
    let list = this.slotLeaves[slot]
    if (list === undefined) this.slotLeaves[slot] = list = this.host.leaveSlot(this, slot)
    return list
  }

  /** Visitors at a `$ref` site of this position. */
  siteVisitors(): readonly Bound[] {
    this.#siteVisitors ??= this.host.siteVisitors(this)
    return this.#siteVisitors
  }

  #fill(slot: number): { labels: readonly string[]; visitors: readonly Bound[] } {
    const filled = this.host.slot(this, slot)
    this.slotLabels[slot] = filled.labels
    this.slotVisitors[slot] = filled.visitors
    return filled
  }
}

export interface StateInit {
  readonly struct: TreeNode | undefined
  readonly positions: readonly Position[]
  readonly kindId: number
  readonly refKind: string
  readonly refKindId: number
  readonly pathVisitors: readonly Bound[]
  readonly host: StateHost
}

/**
 * No child of a node can be a kind node or carry a visitor: no path positions, a fixed position, and no kind node below
 * (no path key, or only structural positions without kind nodes below them).
 */
const isLeaf = (struct: TreeNode | undefined, positions: readonly Position[], dynamic: boolean): boolean =>
  positions.length === 0 && struct !== undefined && !dynamic && memberPositions(struct).every(inert)

/** Every position of a `follow: "resolved"` rule follows (none is raw data below a `$ref` kept as written). */
const followsAll = (positions: readonly Position[]): boolean =>
  positions.every((p) => p.follow || p.rule.def.follow !== "resolved")

const NO_META: TreeMeta = {}
const NO_DYNAMIC: DynamicLabels = {}

/** The code of a scope operation (`inherit` for none or an unknown one). */
const scopeCode = (scope: string | undefined): number => SCOPE_CODES[scope ?? "inherit"] ?? 0

/**
 * The label slot of a node: whether it has an `enum` (enum-like positions), its scope (positions whose labels follow
 * the scope) and whether tags are services.
 */
export const slotOf = (state: State, hasEnum: boolean, scope: number, tagServices: boolean): number =>
  (hasEnum ? 1 : 0) + (state.ioByScope ? 2 * (scope % 3) : 0) + (state.tagService && tagServices ? 6 : 0)
