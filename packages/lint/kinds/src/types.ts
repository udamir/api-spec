// Kind trees (design chapter 16 §16.3, "structure trees" there): what each position of an API document is. Types only.
//
// A kind tree is a json-crawl rule set whose path keys are positions (`"/paths"`, `"/*"`, `"/x-*"`) and whose other
// members are meta. Resolution of a child is exact-wins, not merged: the exact key, else the longest prefix key (string
// keys only), else `"/*"`; `"/x-*": undefined` maps extension keys to nothing below a `"/*"` map.

/** How a position changes the request/response scope of the walk. */
export type ScopeOp = "inherit" | "input" | "output" | "none" | "invert" | "flip" | "action"

/** Request or response side of the API (inverted inside callbacks and webhooks); null outside both. */
export type Scope = "request" | "response" | null

/** Where the canonical `name` of a kind comes from. */
export type NameSource =
  | "none"
  | "key"
  | "member"
  | "operationId"
  | "workflowId"
  | "stepId"
  | "infoTitle"
  | "message"
  | "protoTitle"
  | "value"

/** What the canonical `type` of a kind reads. */
export type TypeSource =
  | "none"
  | "schema"
  | "parameter"
  | "message"
  | "enum"
  | "protoField"
  | "protoMethodMessage"
  | "literal"

/** What the canonical `required` of a kind reads. */
export type RequiredSource = "none" | "parentList" | "member" | "proto"

/** Canonical property sources of a position (absent members: the kind has no such property). */
export interface KindProps {
  readonly name?: NameSource
  readonly type?: TypeSource
  readonly required?: RequiredSource
  /** The kind has a `deprecated` flag (`deprecated: true`; ProtoAPI: a `deprecation` or `options.deprecated`). */
  readonly deprecated?: boolean
}

/** Labels decided per value or scope. */
export interface DynamicLabels {
  /** `Enum` when the value has an `enum` array. */
  readonly enumLike?: boolean
  /** `Input` in the request scope, `Output` in the response scope. */
  readonly ioByScope?: boolean
  /** `Service` when the run treats OpenAPI tags as services. */
  readonly tagService?: boolean
}

/** Meta members of a position (every member that is not a path key). */
export interface KindMeta {
  /** Format kind (`oas:Operation`); `""` or absent for a structural map or list that is no node. */
  readonly kind?: string
  /** Canonical labels (`Operation`, `Type`, `Field`, …) and vendor labels in a namespace (`redocly:MediaTypesMap`). */
  readonly labels?: readonly string[]
  readonly dynamicLabels?: DynamicLabels
  /** Labels of a `$ref` written at this position: the role of the position (`Field`, `Output`). */
  readonly refLabels?: readonly string[]
  readonly scope?: ScopeOp
  /** No position below changes the scope (schemas): the callback inversion is dropped. */
  readonly scopeFree?: boolean
  /** `$ref` objects here are references the walk follows (default true; ProtoAPI and GraphAPI: false). */
  readonly deref?: boolean
  /** A `$ref` next to other members is an applicator (JSON Schema 2019-09+): followed before the children. */
  readonly refSiblings?: boolean
  /** Primitive values are nodes (enum values, examples). */
  readonly primitive?: boolean
  /** Value-dependent position: the position of the value (deterministic; memoized per picked position). */
  readonly select?: (value: unknown, container: unknown) => KindNode | undefined
  /** The position used when the value is an array (draft 4–7 `items: [...]`). */
  readonly onArray?: KindNode
  /** The position of a reference target outside every known position (this one without its position labels). */
  readonly base?: KindNode
  readonly props?: KindProps
  /** The key of the position is the URL path of its operations (`paths/*`). */
  readonly pathKey?: boolean
}

/** A position: meta plus json-crawl path keys. */
export type KindNode = KindMeta & { readonly [path: `/${string}`]: KindNode | undefined }

/** The kind tree of one API type and version. */
export interface KindTree {
  /** `openapi@3.1`, `asyncapi@2.6`, `arazzo@1.1`, `graphapi@1.0`, `protoapi@0`. */
  readonly id: string
  readonly family: string
  /** The version as the catalog names it (`oas3_1`, `async2`, `arazzo1`, `graphapi`, `protoapi`). */
  readonly version: string
  /** Kind prefix of the family (`oas`, `asyncapi`, `arazzo`, `gql`, `proto`). */
  readonly prefix: string
  readonly root: KindNode
  /** Every kind of the tree and the labels it can carry (static and dynamic), reference kinds included. */
  readonly kinds: ReadonlyMap<string, readonly string[]>
  /** Version of the tree's content: bumped when a position, kind, label, scope or property source changes. */
  readonly revision: number
}

/** A format: detection, version and the kind tree per version (built once per process, on first use). */
export interface KindsProvider {
  readonly family: string
  readonly prefix: string
  /** Cheap detection on the parsed root. */
  detect(root: unknown): boolean
  versionOf(root: unknown): string | undefined
  /** The tree of a version; undefined for a version the provider does not know. */
  tree(version: string): KindTree | undefined
}

// ---------------------------------------------------------------------------------------------------------------
// Canonical properties (internal): what the property getters read from a node
// ---------------------------------------------------------------------------------------------------------------

/** The property sources of a node's position, every member set. */
export interface PropertyRule {
  readonly name: NameSource
  readonly type: TypeSource
  readonly required: RequiredSource
  readonly deprecatable: boolean
  readonly pathKey: boolean
}

/** A node as the canonical property getters read it (the model's nodes and the tree walk's frames). */
export interface PropertyNode {
  readonly rule: PropertyRule
  readonly kind: string
  readonly family: string
  readonly value: unknown
  readonly key: string | number | undefined
  readonly scope: Scope
  readonly parentNode: PropertyNode | null
  /** The node a reference (or a schema `$ref` with siblings) points at. */
  readonly target: PropertyNode | null
  get(property: string): unknown
}

/** What property getters need from the run. */
export interface PropertyContext {
  /** Read `summary` when `description` is absent (an option; off by default). */
  readonly summaryFallback: boolean
  /** The value of a local reference (`#/...`), undefined when it does not resolve. */
  resolveRef(ref: string): unknown
}
