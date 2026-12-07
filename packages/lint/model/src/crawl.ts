// The model crawl (R-04): one walk of the raw document along the kind tree. A `$ref` is followed with the kind and
// scope of the referencing site; each (value, kind, state) is visited once (memo), so shared components are visited
// once per distinct kind and scope and cycles terminate. Nodes keep the path where they are written.

import { getString, hasOwn, isObject, isObjectLike, itemAt, type Segment } from "@api-spec/lint-core"
import { Node } from "./node.ts"
import { referenceKind, SCOPE_OP, type CanonicalKind, type KindRule, type ScopeCode } from "@api-spec/lint-kinds"
import { childRule, refOf, settle, type ModelStore } from "./store.ts"

export type Visitor = (node: Node) => void

/** Labels of a role at a position, which a reference written there keeps: a property is a Field, a header Output. */
const ROLE_LABELS: ReadonlySet<CanonicalKind> = new Set(["Field", "Output"])

// next state per scope operation (rows: inherit, input, output, none, invert, flip) and state: 0 null, 1 request,
// 2 response, 3–5 the same inside callbacks and webhooks (inverted)
const TRANSITIONS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5],
  [1, 1, 1, 5, 5, 5],
  [2, 2, 2, 4, 4, 4],
  [0, 0, 0, 3, 3, 3],
  [3, 3, 3, 0, 0, 0],
  [0, 2, 1, 3, 5, 4],
]

const ACTIONS: Readonly<Record<string, ScopeCode>> = { receive: SCOPE_OP.input, send: SCOPE_OP.output }

/** The state after a position's scope operation; AsyncAPI 3 operations take it from their `action`. */
export const applyScope = (op: ScopeCode, state: number, value: unknown): number => {
  const row = op === SCOPE_OP.action ? (ACTIONS[getString(value, "action") ?? ""] ?? SCOPE_OP.none) : op
  return itemAt(itemAt(TRANSITIONS, row), state)
}

const computeLabels = (rule: KindRule, hasEnum: boolean, scope: number, tag: boolean): readonly CanonicalKind[] => {
  const labels: CanonicalKind[] = [...rule.labels]
  if (hasEnum) labels.push("Enum")
  if (scope === 1) labels.push("Input")
  if (scope === 2) labels.push("Output")
  if (tag) labels.push("Service")
  return labels
}

/** Canonical labels of a node: the rule's, plus Enum, Input/Output by scope and Service by option. */
export const labelsOf = (
  rule: KindRule,
  value: unknown,
  state: number,
  tagServices: boolean,
): readonly CanonicalKind[] => {
  const hasEnum = rule.enumLike && isObject(value) && Array.isArray(value["enum"])
  const scope = rule.ioByScope ? state % 3 : 0
  const tag = rule.tagService && tagServices
  const slot = (hasEnum ? 1 : 0) + 2 * scope + (tag ? 6 : 0)
  let labels = rule.labelCache[slot]
  if (labels === undefined) {
    labels = computeLabels(rule, hasEnum, scope, tag)
    rule.labelCache[slot] = labels
  }
  return labels
}

export class Crawler {
  private readonly store: ModelStore
  private readonly visitor: Visitor | undefined
  private readonly tagServices: boolean
  /** Only the document node: the crawl does not descend. */
  private readonly rootOnly: boolean
  private parent: Node | null = null
  private state = 0
  /** The next node takes `state` as is: it is the target of a reference that already applied its scope. */
  private keepState = false
  private segs: Segment[] = []
  private baseNode: Node | null = null
  private baseDepth = 0
  private container: unknown = undefined

  constructor(store: ModelStore, tagServices: boolean, visitor: Visitor | undefined, rootOnly = false) {
    this.store = store
    this.tagServices = tagServices
    this.visitor = visitor
    this.rootOnly = rootOnly
  }

  run(): void {
    if (this.store.tree !== undefined) this.position(this.store.tree, this.store.data, undefined)
  }

  private position(rule: KindRule, value: unknown, key: Segment | undefined): Node | null {
    const r = settle(rule, value, this.container)
    if (r === undefined) return null
    if (!isObjectLike(value))
      return r.primitive && r.kind !== "" ? this.create(r, value, key, this.stateFor(r, value)) : null
    if (r.kind === "") {
      this.structural(r, value)
      return null
    }
    // a kind is an object: an array is a node only through a list rule (`onArray`)
    return Array.isArray(value) ? null : this.object(r, value, key)
  }

  private object(rule: KindRule, value: object, key: Segment | undefined): Node {
    const ref = this.collect(value, rule.refSiblings)
    return ref !== undefined && rule.deref ? this.reference(rule, value, key, ref) : this.enter(rule, value, key)
  }

  /** Records the `$ref` of a reference object at the current path. */
  private collect(value: object, siblings: boolean): string | undefined {
    const ref = refOf(value, siblings)
    if (ref !== undefined) this.store.refs.add(value, [...this.segs], ref)
    return ref
  }

  private stateFor(rule: KindRule, value: unknown): number {
    const state = this.keepState ? this.state : applyScope(rule.scope, this.state, value)
    this.keepState = false
    return rule.scopeFree ? state % 3 : state
  }

  private structural(rule: KindRule, value: object): void {
    this.collect(value, false)
    const saved = this.state
    this.state = this.stateFor(rule, value)
    this.children(rule, value)
    this.state = saved
  }

  private enter(rule: KindRule, value: object, key: Segment | undefined): Node {
    const state = this.stateFor(rule, value)
    const existing = this.store.find(value, rule.kind, state)
    if (existing !== undefined) return existing
    const node = this.create(rule, value, key, state)
    if (this.rootOnly) return node
    const { parent, baseNode, baseDepth } = this
    const savedState = this.state
    this.parent = node
    this.state = state
    this.baseNode = node
    this.baseDepth = this.segs.length
    if (rule.refSiblings) this.edge(node, rule, value)
    this.children(rule, value)
    this.parent = parent
    this.state = savedState
    this.baseNode = baseNode
    this.baseDepth = baseDepth
    return node
  }

  private create(rule: KindRule, value: unknown, key: Segment | undefined, state: number): Node {
    return this.register(this.make(rule, value, key, state))
  }

  private make(rule: KindRule, value: unknown, key: Segment | undefined, state: number): Node {
    const node = new Node(this.store.host, rule, value, state)
    node.key = key
    node.parentNode = this.parent
    node.base = this.baseNode
    node.tail = this.segs.slice(this.baseDepth)
    node.canonical = labelsOf(rule, value, state, this.tagServices)
    return node
  }

  private register(node: Node): Node {
    this.store.add(node)
    this.visitor?.(node)
    return node
  }

  private children(rule: KindRule, value: object): void {
    if (Array.isArray(value)) {
      if (rule.any !== undefined) this.items(rule.any, value)
      return
    }
    if (rule.children.size === 0 && rule.any === undefined) return
    for (const key in value) {
      const child = hasOwn(value, key) ? childRule(rule, key) : undefined
      if (child === undefined) continue
      this.segs.push(key)
      this.container = value
      this.position(child, Reflect.get(value, key), key)
      this.segs.pop()
    }
  }

  private items(rule: KindRule, list: readonly unknown[]): void {
    for (let index = 0; index < list.length; index++) {
      this.segs.push(index)
      this.container = list
      this.position(rule, list[index], index)
      this.segs.pop()
    }
  }

  /** A reference object: a node of the site (`<prefix>:Reference`), then its target with the site's kind and scope. */
  private reference(rule: KindRule, value: object, key: Segment | undefined, ref: string): Node {
    const kind = referenceKind(rule.family)
    const state = this.stateFor(rule, value)
    const existing = this.store.find(value, kind, state)
    if (existing !== undefined) return existing
    const site = this.make(rule, value, key, state)
    site.kind = kind
    site.canonical = rule.refLabels ??= rule.labels.filter((label) => ROLE_LABELS.has(label))
    this.register(site)
    this.follow(site, rule, ref)
    return site
  }

  /** A schema `$ref` next to other keywords (JSON Schema 2019-09+): the target is visited below the schema. */
  private edge(node: Node, rule: KindRule, value: object): void {
    const ref = getString(value, "$ref")
    if (ref === undefined) return
    this.store.refs.add(value, [...this.segs], ref)
    this.follow(node, rule, ref)
  }

  private follow(site: Node, rule: KindRule, ref: string): void {
    const target = this.store.resolve(ref, rule)
    if (target === null) return
    const positional = this.store.positionalRule(target.path)
    const targetRule = positional !== null && positional.kind === rule.kind ? positional : rule.base
    const { parent, state, segs, baseNode, baseDepth } = this
    this.parent = site
    this.state = site.state
    this.keepState = true
    this.segs = [...target.path]
    this.baseNode = null
    this.baseDepth = 0
    this.container = target.container
    site.target = this.position(targetRule, target.value, target.path.at(-1))
    this.keepState = false
    this.parent = parent
    this.state = state
    this.segs = segs
    this.baseNode = baseNode
    this.baseDepth = baseDepth
  }
}
