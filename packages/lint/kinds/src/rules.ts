// Kind-tree builders: a node's kind comes from its position (api-smart-diff style rule trees). A `KindRule` describes
// one position: the kind it gives, canonical labels, how it changes the crawl scope, and the rules of its children.
// The builders are the one source of the kind trees: the model crawls `KindRule`s, the tree engine the `TreeNode`s
// emitted from them (`emit.ts`).

import type { TreeNameSource, TreeRequiredSource, TreeTypeSource } from "./internal-types.ts"

/** The API families of the built-in kind trees (the literals of `@api-spec/lint-core`'s `FormatFamily`). */
export type FormatFamily = "openapi" | "asyncapi" | "protoapi" | "json-schema" | "arazzo" | "unknown"

export type { TreeNameSource, TreeRequiredSource, TreeTypeSource } from "./internal-types.ts"

/** Canonical kinds shared by OpenAPI, AsyncAPI and ProtoAPI (design 04 §4.1). */
export type CanonicalKind =
  | "Api"
  | "Service"
  | "Operation"
  | "Input"
  | "Output"
  | "Type"
  | "Field"
  | "Enum"
  | "EnumValue"
  | "Server"
  | "SecurityScheme"
  | "Example"

/** How a position changes the crawl state (scope and the callback inversion). */
export const SCOPE_OP = {
  inherit: 0,
  /** request side of the API (response inside callbacks and webhooks) */
  input: 1,
  /** response side of the API (request inside callbacks and webhooks) */
  output: 2,
  none: 3,
  /** scope null, inversion toggled: callbacks and webhooks */
  invert: 4,
  /** request and response swapped: AsyncAPI replies */
  flip: 5,
  /** AsyncAPI 3 operation: `action: receive` is input, `send` is output */
  action: 6,
} as const
export type ScopeCode = (typeof SCOPE_OP)[keyof typeof SCOPE_OP]

/** Picks the rule of a position from its value and the value of the object it is a member of. */
export type Selector = (value: unknown, container: unknown) => KindRule | undefined

export class KindRule {
  /** Format kind, `""` for a structural position that is not a node (a map of named children). */
  kind: string
  family: FormatFamily
  labels: readonly CanonicalKind[] = []
  scope: ScopeCode = SCOPE_OP.inherit
  children = new Map<string, KindRule>()
  /** Rule of every member (object) or item (array) without an exact rule. */
  any: KindRule | undefined = undefined
  /** `any` does not apply to `x-` keys (maps that allow specification extensions). */
  anySkipsExtensions = false
  /** Rule used instead when the value is an array (`items: [ ... ]` in draft 4–7). */
  onArray: KindRule | undefined = undefined
  select: Selector | undefined = undefined
  /** The rules `select` can pick (so the kinds of a tree can be listed without running it). */
  picks: readonly KindRule[] = []
  /** Objects with `$ref` are references that the crawl follows (false: ProtoAPI, references are only collected). */
  deref = true
  /** `$ref` with sibling keywords is a schema applicator (JSON Schema 2019-09+), not a reference. */
  refSiblings = false
  /** Non-object values get a node (enum values, examples). */
  primitive = false
  /** No position below changes the scope (schemas): the inversion is dropped, so a node is visited once per scope. */
  scopeFree = false
  /** `enum` makes the node an `Enum` and its items `EnumValue`s. */
  enumLike = false
  /** Input or Output follows the scope (AsyncAPI messages). */
  ioByScope = false
  /** `Service` when the model treats OpenAPI tags as services. */
  tagService = false
  deprecatable = false
  /** The key of the position is the URL path of its operations (`paths/*`). */
  pathKey = false
  name: TreeNameSource = "none"
  type: TreeTypeSource = "none"
  required: TreeRequiredSource = "none"
  /** The rule without position-specific labels, used for a reference target outside any known position. */
  base: KindRule = this
  /** Labels of a reference written at this position: the role labels of the position (Field, Output). */
  refLabels: readonly CanonicalKind[] | undefined = undefined
  /** Labels cache per (enum, scope, tag service) combination. */
  labelCache: (readonly CanonicalKind[] | undefined)[] = []

  constructor(kind: string, family: FormatFamily) {
    this.kind = kind
    this.family = family
  }
}

/** Options of `rule()`: every field of a `KindRule` that a tree sets. */
export interface RuleSpec {
  readonly labels?: readonly CanonicalKind[]
  readonly scope?: ScopeCode
  readonly children?: Readonly<Record<string, KindRule>>
  readonly any?: KindRule
  readonly anySkipsExtensions?: boolean
  readonly onArray?: KindRule
  readonly select?: Selector
  readonly picks?: readonly KindRule[]
  readonly deref?: boolean
  readonly refSiblings?: boolean
  readonly primitive?: boolean
  readonly scopeFree?: boolean
  readonly enumLike?: boolean
  readonly ioByScope?: boolean
  readonly tagService?: boolean
  readonly deprecatable?: boolean
  readonly pathKey?: boolean
  readonly name?: TreeNameSource
  readonly type?: TreeTypeSource
  readonly required?: TreeRequiredSource
}

const assignPositionFlags = (target: KindRule, spec: RuleSpec): void => {
  target.anySkipsExtensions = spec.anySkipsExtensions ?? target.anySkipsExtensions
  target.deref = spec.deref ?? target.deref
  target.refSiblings = spec.refSiblings ?? target.refSiblings
  target.primitive = spec.primitive ?? target.primitive
  target.scopeFree = spec.scopeFree ?? target.scopeFree
}

const assignFlags = (target: KindRule, spec: RuleSpec): void => {
  assignPositionFlags(target, spec)
  target.enumLike = spec.enumLike ?? target.enumLike
  target.ioByScope = spec.ioByScope ?? target.ioByScope
  target.tagService = spec.tagService ?? target.tagService
  target.deprecatable = spec.deprecatable ?? target.deprecatable
  target.pathKey = spec.pathKey ?? target.pathKey
}

const assignSources = (target: KindRule, spec: RuleSpec): void => {
  target.name = spec.name ?? target.name
  target.type = spec.type ?? target.type
  target.required = spec.required ?? target.required
  target.labels = spec.labels ?? target.labels
  target.scope = spec.scope ?? target.scope
  target.select = spec.select ?? target.select
  target.picks = spec.picks ?? target.picks
  target.onArray = spec.onArray ?? target.onArray
  target.any = spec.any ?? target.any
}

/** Sets fields of an existing rule (used to close recursive trees). */
export const extend = (target: KindRule, spec: RuleSpec): KindRule => {
  assignFlags(target, spec)
  assignSources(target, spec)
  for (const [key, child] of Object.entries(spec.children ?? {})) target.children.set(key, child)
  return target
}

/** A rule of `kind` (`""` for a structural position). */
export const rule = (kind: string, family: FormatFamily, spec: RuleSpec = {}): KindRule =>
  extend(new KindRule(kind, family), spec)

/** A copy of `source` with other labels or sources; children are shared and `base` points at the source's base. */
export const variant = (source: KindRule, spec: Omit<RuleSpec, "children">): KindRule => {
  const copy = Object.assign(new KindRule(source.kind, source.family), source)
  copy.labelCache = []
  copy.refLabels = undefined
  return extend(copy, spec)
}

/** A structural map whose every member has `child`'s rule. */
export const mapOf = (child: KindRule, skipExtensions = false): KindRule =>
  rule("", child.family, { any: child, anySkipsExtensions: skipExtensions })

/** A structural array whose every item has `child`'s rule. */
export const listOf = (child: KindRule): KindRule => rule("", child.family, { any: child })

/** Kind ids are prefixed by family: `oas:Operation`, `asyncapi:Message`, `proto:Field`. */
export const KIND_PREFIX: Readonly<Record<FormatFamily, string>> = {
  openapi: "oas",
  asyncapi: "asyncapi",
  protoapi: "proto",
  "json-schema": "schema",
  arazzo: "arazzo",
  unknown: "unknown",
}

/** The kind of a reference object written at a position of `family`. */
export const referenceKind = (family: FormatFamily): string => `${KIND_PREFIX[family]}:Reference`
