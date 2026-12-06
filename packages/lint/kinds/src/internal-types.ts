// The kind trees as the engine walks them (internal): the built-in trees' superset of the provider contract (property
// sources of the built-in formats, labels decided per value or scope), the derived members of a tree, and what the
// canonical property getters read. Types only.

import type { Family, KindMeta, NameSource, RequiredSource, Scope, TypeSource } from "./types.ts"

/** Name sources of the built-in trees: the provider ones and those of the built-in formats. */
export type TreeNameSource = NameSource | "operationId" | "workflowId" | "stepId" | "message" | "protoTitle"

/** Type sources of the built-in trees: the provider ones and those of the built-in formats. */
export type TreeTypeSource = TypeSource | "parameter" | "message" | "protoField" | "protoMethodMessage"

/** Required sources of the built-in trees: the provider ones and ProtoAPI's. */
export type TreeRequiredSource = RequiredSource | "proto"

/** Canonical property sources of a position of a walked tree. */
export interface TreeProps {
  readonly name?: TreeNameSource
  readonly type?: TreeTypeSource
  readonly required?: TreeRequiredSource
  /** The kind has a `deprecated` flag (`deprecated: true`; ProtoAPI: a `deprecation` or `options.deprecated`). */
  readonly deprecated?: boolean
}

/** Labels decided per value or scope (built-in OpenAPI and AsyncAPI mechanics). */
export interface DynamicLabels {
  /** `Enum` when the value has an `enum` array. */
  readonly enumLike?: boolean
  /** `Input` in the request scope, `Output` in the response scope. */
  readonly ioByScope?: boolean
  /** `Service` when the run treats OpenAPI tags as services. */
  readonly tagService?: boolean
}

/** Meta members of a position of a walked tree: a provider's `KindMeta`, or a built-in tree's superset. */
export interface TreeMeta extends Omit<KindMeta, "props" | "select" | "onArray" | "base"> {
  readonly dynamicLabels?: DynamicLabels
  readonly select?: (value: unknown, container: unknown) => TreeNode | undefined
  readonly onArray?: TreeNode
  readonly base?: TreeNode
  readonly props?: TreeProps
}

/** A position of a walked tree: meta plus json-crawl path keys. A provider's `KindNode` is one. */
export type TreeNode = TreeMeta & { readonly [path: `/${string}`]: TreeNode | undefined }

/** A kind tree as the engine walks it: a built-in tree, or a provider's with the members the engine derives. */
export interface EngineTree {
  /** `openapi@3.1`, `asyncapi@2.6`, `arazzo@1.1`, `graphapi@1.0`, `protoapi@0`; `<family>@<version>` of a provider. */
  readonly id: string
  readonly family: Family
  /** The version as the catalog names it (`oas3_1`, `async2`, `arazzo1`, `graphapi`, `protoapi`). */
  readonly version: string
  /** Kind prefix of the family (`oas`, `asyncapi`, `arazzo`, `gql`, `proto`). */
  readonly prefix: string
  readonly root: TreeNode
  /** Every kind of the tree and the labels it can carry (static and dynamic), reference kinds included. */
  readonly kinds: ReadonlyMap<string, readonly string[]>
  /** Version of the tree's content: bumped when a position, kind, label, scope or property source changes. */
  readonly revision: number
}

// ---------------------------------------------------------------------------------------------------------------
// Canonical properties: what the property getters read from a node
// ---------------------------------------------------------------------------------------------------------------

/** The property sources of a node's position, every member set. */
export interface PropertyRule {
  readonly name: TreeNameSource
  readonly type: TreeTypeSource
  readonly required: TreeRequiredSource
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
