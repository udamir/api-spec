// What the schema and example rules read of a document: Redocly's spec version of it, the checked node as its checks
// see it (`Checked`, the site of `tree-sites.ts`) and, for Redocly's `x-webhooks` vendor facet (D-57,
// D-64), the nodes written under OpenAPI 3.0 `x-webhooks`, which the walk does not reach.

import {
  getProp,
  isObject,
  isPlainObject,
  type JsonObject,
  type JsonPath,
  type ModelNode,
  type NativeRuleContext,
} from "../../../core/index.ts"
import { buildModel, detectFormats, nodesOfKinds, type Model } from "../../../model/index.ts"

/** Redocly's spec versions (`specVersion`), as the rules distinguish them; null for other formats. */
export type SpecVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3"

const OAS: Readonly<Record<string, SpecVersion>> = { "3.0": "oas3_0", "3.1": "oas3_1" }

/** The data of a v1 rule's run (the Arazzo rules): the bundle (the engine sets `root`), else the document. */
export const dataOf = (context: NativeRuleContext): unknown => context.root ?? context.document.data

/**
 * The spec version of an OpenAPI or AsyncAPI document, from its version member (the detected formats can be only the
 * major ones a ruleset lists, `OpenAPI 3.x`).
 */
export const specVersionIn = (data: unknown): SpecVersion => {
  const asyncapi = getProp(data, "asyncapi")
  if (asyncapi !== undefined) return typeof asyncapi === "string" && asyncapi.startsWith("3") ? "async3" : "async2"
  const openapi = getProp(data, "openapi")
  if (typeof openapi !== "string") return "oas2"
  return OAS[openapi.slice(0, 3)] ?? "oas3_2"
}

/** Extras of a report besides its message and path. */
export interface SiteReport {
  readonly onKey?: boolean
}

/** A kind node above a checked one, through `$ref` sites: a parent view of the walk, or an `x-webhooks` model node. */
export interface Above {
  readonly kind: string
  readonly value: unknown
  parent(): Above | undefined
}

/** The `$ref`s written at the items of an array of the checked node, by index (undefined: not known). */
export type WrittenRefs = (index: number) => string | undefined

/** What a site rule's check reads and reports through: the visited node (`tree-sites.ts`) or an `x-webhooks` node. */
export interface Checked {
  readonly value: JsonObject
  readonly version: SpecVersion
  /** The data the document's nodes are written in (the bundle). */
  readonly root: unknown
  /** The document path of the node (for related places and messages). */
  readonly path: JsonPath
  /** The nearest kind node above the checked one, through `$ref` sites. */
  parent(): Above | undefined
  report(path: JsonPath, message: string, extras?: SiteReport): void
  /**
   * Runs `work` with the `$ref`s written at the items of the node's `keyword` array, after the walk (the items' `$ref`
   * sites are visited after the node), with a site that reports at absolute paths.
   */
  withRefs(keyword: string, work: (site: Checked, written: WrittenRefs) => void): void
}

const shims = new WeakMap<object, Model>()

/**
 * The model of a 3.0 document's `x-webhooks` with its components, built once per document (every schema rule with
 * the facet visits it; building it per rule and document cost about 15 model builds of the components). OpenAPI 3.0
 * paths need keys that start with `/`; webhook keys are names, so the shim is a 3.1 document.
 */
const shimModel = (data: Readonly<Record<string, unknown>>, hooks: unknown): Model => {
  let model = shims.get(data)
  if (model === undefined) {
    const shim = {
      openapi: "3.1.0",
      info: { title: "", version: "" },
      webhooks: hooks,
      components: data["components"] ?? {},
    }
    model = buildModel(shim, detectFormats(shim))
    shims.set(data, model)
  }
  return model
}

/** A node of `kinds` written under OpenAPI 3.0 `x-webhooks`, with its document path. */
export interface XWebhookNode {
  readonly node: ModelNode
  readonly value: JsonObject
  readonly path: JsonPath
}

/** The nodes of `kinds` written under OpenAPI 3.0 `x-webhooks` (Redocly's walk types them as webhooks). */
export const xWebhookNodes = (data: unknown, kinds: ReadonlySet<string>, version: SpecVersion): XWebhookNode[] => {
  const hooks = getProp(data, "x-webhooks")
  if (version !== "oas3_0" || !isObject(hooks) || !isObject(data)) return []
  const nodes: XWebhookNode[] = []
  for (const node of nodesOfKinds(shimModel(data, hooks), kinds)) {
    if (node.path[0] !== "webhooks" || !isPlainObject(node.value)) continue
    nodes.push({ node, value: node.value, path: ["x-webhooks", ...node.path.slice(1)] })
  }
  return nodes
}
