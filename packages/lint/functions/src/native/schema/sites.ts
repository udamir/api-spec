// Where the schema rules run: every Schema node of the model once per schema object (a schema reached from several
// scopes is one definition, as Redocly's walk visits each node of a type once), and, for Redocly's `x-webhooks`
// vendor facet (D-57, D-64), the schemas written under OpenAPI 3.0 `x-webhooks`, which the model does not crawl.

import {
  getProp,
  isObject,
  isPlainObject,
  type FormatFamily,
  type JsonObject,
  type JsonPath,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
} from "@fast-lint/core"
import { buildModel, detectFormats, type Model } from "@fast-lint/model"
import { nativeRule } from "./implementation.ts"

/** Redocly's spec versions (`specVersion`), as the rules distinguish them; null for other formats. */
export type SpecVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3"

const OAS: Readonly<Record<string, SpecVersion>> = { "3.0": "oas3_0", "3.1": "oas3_1" }

/** The data the model was built on: the bundle (the engine sets `root`), else the document as written. */
export const dataOf = (context: NativeRuleContext): unknown => context.root ?? context.document.data

/**
 * The spec version of the linted OpenAPI or AsyncAPI document, from its version member (the detected formats can be
 * only the major ones a ruleset lists, `OpenAPI 3.x`).
 */
export const specVersionOf = (context: NativeRuleContext): SpecVersion => {
  const data = dataOf(context)
  const asyncapi = getProp(data, "asyncapi")
  if (asyncapi !== undefined) return typeof asyncapi === "string" && asyncapi.startsWith("3") ? "async3" : "async2"
  const openapi = getProp(data, "openapi")
  if (typeof openapi !== "string") return "oas2"
  return OAS[openapi.slice(0, 3)] ?? "oas3_2"
}

/** The document node above a node (paths of reports at absolute places start there). */
export const rootOf = (node: ModelNode): ModelNode => {
  let current = node
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent()) current = parent
  return current
}

/** Extras of a report besides its message and path. */
export interface SiteReport {
  readonly onKey?: boolean
}

/** A node a rule checks, with reports relative to it (the node's own path, or its `x-webhooks` path). */
export interface Site {
  readonly node: ModelNode
  readonly value: JsonObject
  readonly version: SpecVersion
  /** The document path of the node (for related places and messages). */
  readonly path: JsonPath
  report(path: JsonPath, message: string, extras?: SiteReport): void
}

const modelSite = (node: ModelNode, value: JsonObject, context: NativeRuleContext, version: SpecVersion): Site => ({
  node,
  value,
  version,
  path: node.path,
  report: (path, message, extras) => {
    context.report({ message, path, ...(extras?.onKey === true ? { onKey: true } : {}) })
  },
})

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

/** The nodes of `kinds` written under OpenAPI 3.0 `x-webhooks` (Redocly's walk types them as webhooks). */
export const xWebhookSites = (
  root: ModelNode,
  context: NativeRuleContext,
  kinds: ReadonlySet<string>,
  version: SpecVersion,
): Site[] => {
  const data = dataOf(context)
  const hooks = getProp(data, "x-webhooks")
  if (version !== "oas3_0" || !isObject(hooks) || !isObject(data)) return []
  const model = shimModel(data, hooks)
  const sites: Site[] = []
  model.visit((node) => {
    if (!kinds.has(node.kind) || node.path[0] !== "webhooks" || !isPlainObject(node.value)) return
    const path = ["x-webhooks", ...node.path.slice(1)]
    sites.push({
      node,
      value: node.value,
      version,
      path,
      report: (below, message, extras) => {
        context.report({
          message,
          at: root,
          path: [...path, ...below],
          ...(extras?.onKey === true ? { onKey: true } : {}),
        })
      },
    })
  })
  return sites
}

/** Run state of a site rule: the objects already checked. */
export interface SiteState {
  readonly seen: WeakSet<object>
  /** Work a check deferred to the end of the crawl (when every node of the model is known). */
  readonly pending: (() => void)[]
}

export interface SiteRuleSpec {
  readonly name: string
  /** The kinds checked (format kinds). */
  readonly kinds: readonly string[]
  readonly families: readonly FormatFamily[]
  readonly documentationUrl: string
  readonly options?: Readonly<Record<string, unknown>>
  /** Also check the nodes under OpenAPI 3.0 `x-webhooks` (Redocly's vendor facet). */
  readonly xWebhooks: boolean
  /** Checks a site; work that needs the whole model goes to `defer`, run after the crawl. */
  readonly check: (site: Site, context: NativeRuleContext, defer: (work: () => void) => void) => void
}

const DOCUMENT = "oas:Document"

/** A rule that checks each object of its kinds once (plain objects only). */
export const siteRule = (spec: SiteRuleSpec): NativeRule<SiteState> => {
  const kinds = new Set(spec.kinds)
  const run = (site: Site, context: NativeRuleContext, state: SiteState): void => {
    if (state.seen.has(site.value)) return
    state.seen.add(site.value)
    spec.check(site, context, (work) => state.pending.push(work))
  }
  return nativeRule<SiteState>({
    name: spec.name,
    on: spec.xWebhooks ? [...spec.kinds, DOCUMENT] : spec.kinds,
    families: spec.families,
    documentationUrl: spec.documentationUrl,
    ...(spec.options === undefined ? {} : { options: spec.options }),
    create: () => ({ seen: new WeakSet(), pending: [] }),
    finalize: (state) => {
      for (const work of state.pending) work()
    },
    check(node, context, state) {
      const version = specVersionOf(context)
      if (node.kind === DOCUMENT) {
        for (const site of xWebhookSites(node, context, kinds, version)) run(site, context, state)
        return
      }
      /* v8 ignore next -- the model's nodes of the checked kinds are objects (a boolean schema is no node) */
      if (isPlainObject(node.value)) run(modelSite(node, node.value, context, version), context, state)
    },
  })
}
