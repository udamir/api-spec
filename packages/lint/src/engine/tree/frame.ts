// A kind node of the tree walk: one frame per (value, kind, scope) visit (only kind nodes allocate one). Frames are the
// parent chain of the node view, the walk memo's entries (`next` chains the frames of one value) and, for rules written
// against the v1 native API, the `ModelNode`s they see: one class, every field set in the constructor, the path built
// on first read from the path of the nearest frame above it, as the model's nodes.

import {
  itemAt,
  toPointer,
  type FormatFamily,
  type JsonPath,
  type ModelNode,
  type ParentView,
  type Scope,
  type Segment,
} from "../../core/index.ts"
import { canonicalProperty, type PropertyContext, type PropertyNode, type PropertyRule } from "../../kinds/index.ts"
import type { State } from "./state.ts"

/** What frames read from their run. */
export interface FrameHost extends PropertyContext {
  readonly family: FormatFamily
}

const SCOPES: readonly Scope[] = [null, "request", "response"]

/** The scope of a walk state (scope index + 3 × inverted inside callbacks and webhooks). */
export const scopeOf = (state: number): Scope => SCOPES[state % 3] ?? null

/** Where a frame's node is: the walk's cursor. */
export interface FrameSource {
  readonly host: FrameHost
  readonly value: unknown
  readonly key: Segment | undefined
  /** The kind node above. */
  readonly parent: Frame | null
  /** A followed target: its path does not continue its parent's. */
  readonly keep: boolean
  /** The node's path: the first `depth` segments. */
  readonly segs: readonly Segment[]
  readonly depth: number
}

export class Frame implements ModelNode, ParentView, PropertyNode {
  readonly host: FrameHost
  readonly value: unknown
  readonly key: Segment | undefined
  readonly kind: string
  readonly kindId: number
  readonly labels: readonly string[]
  readonly rule: PropertyRule
  /** Walk state: scope and callback inversion (0–5). */
  readonly state: number
  readonly parentNode: Frame | null
  /** A `$ref` site whose target is visited below it. */
  readonly reference: boolean
  /** The node a reference (or a schema `$ref` with siblings) points at, once visited. */
  target: Frame | null = null
  /** The next frame of the same value (another kind or scope): the walk memo's chain. */
  next: Frame | null = null
  readonly base: Frame | null
  readonly depth: number
  /**
   * The segments after the base: up to two are kept in `s0`, `s1` (`short` of them, no array per frame: most kind
   * nodes are one or two segments below the one above), more, or the whole path of a frame without a base, in `tail`.
   */
  readonly short: boolean
  readonly s0: Segment
  readonly s1: Segment | undefined
  readonly tail: readonly Segment[]
  #path: JsonPath | undefined = undefined

  /** The node at the cursor in a state, with its walk state; a site has the reference kind and the role labels. */
  // oxlint-disable-next-line complexity -- the hot path: one constructor sets every field (one hidden class, no helper object per frame)
  constructor(at: FrameSource, state: State, scope: number, labels: readonly string[] | null) {
    const parent = at.parent
    const segs = at.segs
    const depth = at.depth
    const base = at.keep || parent === null ? null : parent
    this.host = at.host
    this.value = at.value
    this.key = at.key
    this.kind = labels === null ? state.refKind : state.kind
    this.kindId = labels === null ? state.refKindId : state.kindId
    this.labels = labels ?? state.refLabels
    this.rule = state.props
    this.state = scope
    this.parentNode = parent
    this.reference = labels === null
    this.base = base
    this.depth = depth
    const from = base === null ? 0 : base.depth
    const length = depth - from
    const short = base !== null && length <= 2
    this.short = short
    this.s0 = short ? itemAt(segs, from) : ""
    this.s1 = short && length === 2 ? itemAt(segs, from + 1) : undefined
    this.tail = short ? NO_TAIL : segs.slice(from, depth)
  }

  get family(): FormatFamily {
    return this.host.family
  }

  get scope(): Scope {
    return scopeOf(this.state)
  }

  /** The canonical kinds of the node (`ModelNode`'s name for `labels`). */
  get canonical(): readonly string[] {
    return this.labels
  }

  /** Where the node is written. */
  get path(): JsonPath {
    this.#path ??= pathOf(this)
    return this.#path
  }

  pointer(): string {
    return toPointer(this.path)
  }

  /** The nearest frame above, optionally the nearest of a format kind or label. */
  parent(kind?: string): Frame | undefined {
    let frame = this.parentNode
    if (kind === undefined) return frame ?? undefined
    while (frame !== null && !frame.is(kind)) frame = frame.parentNode
    return frame ?? undefined
  }

  /** True when the node is of `kind`: its format kind or one of its labels. */
  is(kind: string): boolean {
    return this.kind === kind || this.labels.includes(kind)
  }

  get(property: string): unknown {
    return canonicalProperty(this.host, this, property)
  }
}

/** The path of a frame: its base's, then its own segments. */
const pathOf = (frame: Frame): JsonPath => {
  const base = frame.base
  if (base === null) return frame.tail
  if (!frame.short) return [...base.path, ...frame.tail]
  return frame.s1 === undefined ? [...base.path, frame.s0] : [...base.path, frame.s0, frame.s1]
}

const NO_TAIL: readonly Segment[] = []

/** True when a frame or one above it is a `$ref` site: the node below it was reached through a reference. */
export const throughReference = (frame: Frame | null): boolean => {
  for (let f = frame; f !== null; f = f.parentNode) if (f.reference) return true
  return false
}
