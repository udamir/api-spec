// The model node: a document node seen as an instance of a kind. One class, every field set in the constructor, so
// all nodes share one hidden class; the path is built on first read from the path of the nearest node above.

import {
  toPointer,
  type FormatFamily,
  type JsonPath,
  type ModelNode,
  type Scope,
  type Segment,
} from "@api-spec/lint-core"
import type { CanonicalKind, KindRule } from "@api-spec/lint-kinds"

/** What a node needs from its model: canonical properties are computed there. */
export interface NodeHost {
  property(node: Node, name: string): unknown
}

const SCOPES: readonly Scope[] = [null, "request", "response"]
const NO_LABELS: readonly CanonicalKind[] = []
const NO_PATH: JsonPath = []

/** Scope of a crawl state (state = scope index + 3 × inverted). */
export const scopeOfState = (state: number): Scope => SCOPES[state % 3] ?? null

export class Node implements ModelNode {
  kind: string
  canonical: readonly CanonicalKind[] = NO_LABELS
  readonly family: FormatFamily
  readonly value: unknown
  key: string | number | undefined = undefined
  readonly scope: Scope
  /** Crawl state: scope and callback inversion. */
  readonly state: number
  /** The rule of the position (for a reference: the rule of the referencing site). */
  readonly rule: KindRule
  readonly host: NodeHost
  parentNode: Node | null = null
  /** The node a reference (or a schema `$ref` with siblings) points at. */
  target: Node | null = null
  /** Next node of the same value (another kind or scope): the memo chain. */
  next: Node | null = null
  /** The first node of the same value (the head of the memo chain); null for a primitive value. */
  first: Node | null = null
  /** Position in crawl order (the visit order). */
  ordinal = 0
  /** The node whose path prefixes this one, and the segments after it (an absolute path when `base` is null). */
  base: Node | null = null
  tail: readonly Segment[] = NO_PATH
  private cachedPath: JsonPath | undefined = undefined

  constructor(host: NodeHost, rule: KindRule, value: unknown, state: number) {
    this.host = host
    this.rule = rule
    this.kind = rule.kind
    this.family = rule.family
    this.value = value
    this.state = state
    this.scope = scopeOfState(state)
  }

  /** Where the node is written in the document. */
  get path(): JsonPath {
    if (this.cachedPath === undefined)
      this.cachedPath = this.base === null ? this.tail : [...this.base.path, ...this.tail]
    return this.cachedPath
  }

  pointer(): string {
    return toPointer(this.path)
  }

  parent(kind?: string): ModelNode | undefined {
    let node = this.parentNode
    if (kind === undefined) return node ?? undefined
    while (node !== null && node.kind !== kind && !node.canonical.some((label) => label === kind))
      node = node.parentNode
    return node ?? undefined
  }

  get(property: string): unknown {
    return this.host.property(this, property)
  }

  /** True when the node is of `kind`: its format kind or one of its canonical kinds. */
  is(kind: string): boolean {
    return this.kind === kind || this.canonical.some((label) => label === kind)
  }

  /** The node itself, or the node its reference points at. */
  deref(): Node {
    return this.target !== null && this.kind.endsWith(":Reference") ? this.target : this
  }
}
