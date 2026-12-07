// The kind-tree provider contract (design chapter 16 §16.3.6, §16.4.8): what `@api-spec/lint/kinds` publishes, frozen from
// 1.0. Types only. The built-in trees use a superset of these types (`internal-types.ts`), which stays internal.
//
// A kind tree is a json-crawl rule set whose path keys are positions (`"/paths"`, `"/*"`, `"/x-*"`) and whose other
// members are meta. Resolution of a child is exact-wins, not merged: the exact key, else the longest prefix key (string
// keys only), else `"/*"`; `"/x-*": undefined` maps extension keys to nothing below a `"/*"` map.
//
// Extension points (§16.4.8): a provider and its tree are implemented by users (input contract), so the engine may
// accept more without breaking them. Minor: a new optional member, a new accepted literal (a property source, a scope
// operation). Major: a new required member, removing a member or literal, or changing what one means.

/**
 * API types: the built-in ones, and the families of registered kind providers. An open string set (extension point,
 * design §16.4.8): new families are minor; exhaustive switches over it are not promised.
 */
export type Family = "openapi" | "asyncapi" | "arazzo" | "graphapi" | "protoapi" | (string & {})

/** Request or response side of the API a node belongs to (inverted inside callbacks and webhooks); null outside both. */
export type Scope = "request" | "response" | null

/**
 * How a position changes the request/response scope of the walk: `inherit` keeps it, `input` and `output` enter the
 * request or response side (swapped inside callbacks and webhooks), `none` leaves both, `invert` leaves both and
 * toggles the swap (callbacks, webhooks), `flip` swaps request and response (AsyncAPI replies), `action` enters the
 * side the value's `action` names (`receive`: request, `send`: response; AsyncAPI 3 operations). Extension point: a
 * new operation is minor.
 */
export type ScopeOp = "inherit" | "input" | "output" | "none" | "invert" | "flip" | "action"

/**
 * Where the canonical `name` of a kind comes from: `key` (its key in the parent), `member` (its `name` member),
 * `infoTitle` (`info.title`; `description` and `version` then read `info` too), `value` (the value itself, a string),
 * `none` (no name). Extension point: a new source is minor.
 */
export type NameSource = "none" | "key" | "member" | "infoTitle" | "value"

/**
 * What the canonical `type` of a kind reads: `schema` (the JSON Schema `type`, `enum`, `properties`, `items` of the
 * value), `enum` (always `enum`), `literal` (the JSON type of a primitive value), `none` (no type). Extension point: a
 * new source is minor.
 */
export type TypeSource = "none" | "schema" | "enum" | "literal"

/**
 * What the canonical `required` of a kind reads: `member` (a `required: true` member), `parentList` (the key is in the
 * parent's `required` list), `none` (no such property). Extension point: a new source is minor.
 */
export type RequiredSource = "none" | "parentList" | "member"

/**
 * Canonical property sources of a position (absent members: the kind has no such property). Implemented by providers;
 * extension point: a new optional member is minor.
 */
export interface KindProps {
  /** Where `node.prop("name")` reads (default `none`). */
  readonly name?: NameSource
  /** Where `node.prop("type")` reads (default `none`). */
  readonly type?: TypeSource
  /** Where `node.prop("required")` reads (default `none`). */
  readonly required?: RequiredSource
  /** The kind has a `deprecated` flag (`deprecated: true`). */
  readonly deprecated?: boolean
}

/**
 * Meta members of a position (every member that is not a path key). Implemented by providers; extension point: a new
 * optional member is minor.
 */
export interface KindMeta {
  /** Format kind, prefixed by the provider's prefix (`ovl:Action`); `""` or absent for a structural map or list. */
  readonly kind?: string
  /** Canonical labels (`Api`, `Operation`, `Type`, `Field`, …) and vendor labels in a namespace (`redocly:…`). */
  readonly labels?: readonly string[]
  /** Labels of a `$ref` written at this position: the role of the position (`Field`, `Output`). */
  readonly refLabels?: readonly string[]
  /** How the position changes the request/response scope (default `inherit`). */
  readonly scope?: ScopeOp
  /** No position below changes the scope (schemas): the callback inversion is dropped. */
  readonly scopeFree?: boolean
  /** `$ref` objects here are references the walk follows (default true). */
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
  /** Where the canonical properties of the kind read. */
  readonly props?: KindProps
  /** The key of the position is the URL path of its operations. */
  readonly pathKey?: boolean
}

/** A position: meta plus json-crawl path keys (`"/name"`, `"/prefix*"`, `"/*"`). */
export type KindNode = KindMeta & { readonly [path: `/${string}`]: KindNode | undefined }

/**
 * The kind tree of one version of a provider's format. The engine derives the rest (the tree's id, the family and
 * prefix from the provider, every kind and the labels it can carry). Implemented by providers; extension point: a new
 * optional member is minor.
 */
export interface KindTree {
  /** The version as rules name it in `versions` and `node.version` (`overlay1`). */
  readonly version: string
  /** Version of the tree's content: bumped when a position, kind, label, scope or property source changes. */
  readonly revision: number
  /** The document's position. */
  readonly root: KindNode
}

/**
 * A third-party format (`defineKinds`, `registerKinds`): detection, version and the kind tree per version. Implemented
 * by users; extension point: a new optional member is minor. The engine calls `tree` once per version and process.
 */
export interface KindsProvider {
  /** The family rules select it by (`families`, `paths`); not a built-in one or another provider's. */
  readonly family: Family
  /** The prefix of its kinds (`ovl` for `ovl:Action`); not a built-in one or another provider's. */
  readonly prefix: string
  /** Cheap detection on the parsed root (a document of a built-in family never reaches it). */
  detect(root: unknown): boolean
  /** The version of a detected document; undefined for a version the provider does not know (no walk). */
  versionOf(root: unknown): string | undefined
  /** The tree of a version; undefined for a version the provider does not know. */
  tree(version: string): KindTree | undefined
}
