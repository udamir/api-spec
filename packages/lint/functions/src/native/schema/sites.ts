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
} from "@aspec/lint-core"
import { buildModel, detectFormats, firstOfKinds, nodesOfKinds, type Model } from "@aspec/lint-model"
import { nativeRule } from "./implementation.ts"

/** Redocly's spec versions (`specVersion`), as the rules distinguish them; null for other formats. */
export type SpecVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3"

const OAS: Readonly<Record<string, SpecVersion>> = { "3.0": "oas3_0", "3.1": "oas3_1" }

/** The data the model was built on: the bundle (the engine sets `root`), else the document as written. */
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

/** The spec version of the linted document. */
export const specVersionOf = (context: NativeRuleContext): SpecVersion => specVersionIn(dataOf(context))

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

/** A kind node above a checked one, through `$ref` sites: a model node, or a parent view of the tree engine. */
export interface Above {
  readonly kind: string
  readonly value: unknown
  parent(): Above | undefined
}

/** The `$ref`s written at the items of an array of the checked node, by index (undefined: not known). */
export type WrittenRefs = (index: number) => string | undefined

/**
 * What the checks of a ported rule read and report through, on either engine: the model's site (`ModelSite`, the v1
 * `check`), the tree engine's view of the visited node (`tree-sites.ts`), or a node under OpenAPI 3.0 `x-webhooks`.
 */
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
   * Runs `work` with the `$ref`s written at the items of the node's `keyword` array: right away on the model; after
   * the walk on the tree engine (the items' `$ref` sites are visited after the node), with a site that reports at
   * absolute paths.
   */
  withRefs(keyword: string, work: (site: Checked, written: WrittenRefs) => void): void
}

/** A node a rule checks, with reports relative to it (the node's own path, or its `x-webhooks` path). */
export interface Site extends Checked {
  readonly node: ModelNode
}

const reportExtras = (extras: SiteReport | undefined): SiteReport => (extras?.onKey === true ? { onKey: true } : {})

/** `withRefs` of a model site: the written `$ref`s from the engine's `writtenRef`, right away. */
const modelRefs = (
  site: Site,
  context: NativeRuleContext,
  keyword: string,
  work: (site: Checked, written: WrittenRefs) => void,
): void => work(site, (index) => context.writtenRef?.([...site.path, keyword, index])?.ref)

/** A model node as a site (one instance per checked node; `report` on the prototype, the path read when needed). */
class ModelSite implements Site {
  readonly node: ModelNode
  readonly value: JsonObject
  readonly version: SpecVersion
  private readonly context: NativeRuleContext

  constructor(node: ModelNode, value: JsonObject, context: NativeRuleContext, version: SpecVersion) {
    this.node = node
    this.value = value
    this.version = version
    this.context = context
  }

  get path(): JsonPath {
    return this.node.path
  }

  get root(): unknown {
    return dataOf(this.context)
  }

  parent(): Above | undefined {
    return this.node.parent()
  }

  report(path: JsonPath, message: string, extras?: SiteReport): void {
    this.context.report({ message, path, ...reportExtras(extras) })
  }

  withRefs(keyword: string, work: (site: Checked, written: WrittenRefs) => void): void {
    modelRefs(this, this.context, keyword, work)
  }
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

/** The nodes of `kinds` written under OpenAPI 3.0 `x-webhooks` as sites reporting at their document paths. */
export const xWebhookSites = (
  root: ModelNode,
  context: NativeRuleContext,
  kinds: ReadonlySet<string>,
  version: SpecVersion,
): Site[] =>
  xWebhookNodes(dataOf(context), kinds, version).map(({ node, value, path }): Site => {
    const site: Site = {
      node,
      value,
      version,
      path,
      root: dataOf(context),
      parent: () => node.parent(),
      report: (below, message, extras) => {
        context.report({ message, at: root, path: [...path, ...below], ...reportExtras(extras) })
      },
      withRefs: (keyword, work) => modelRefs(site, context, keyword, work),
    }
    return site
  })

/** Run state of a site rule (one per rule and document). */
export class SiteState {
  /**
   * The objects checked at `x-webhooks` sites (and at nodes of another model): a model node of such a value is not
   * checked again. Other repeats of a value are found from the model's memo chain, without a set.
   */
  seen: WeakSet<object> | undefined = undefined
  /** Work a check deferred to the end of the crawl (when every node of the model is known). */
  readonly pending: (() => void)[] = []
  /** The document's spec version, read at the first node. */
  version: SpecVersion | undefined = undefined
  /** Adds work to `pending` (one function per run, handed to every check). */
  readonly defer = (work: () => void): void => {
    this.pending.push(work)
  }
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
  const once = (site: Site, context: NativeRuleContext, state: SiteState): void => {
    const seen = (state.seen ??= new WeakSet())
    if (seen.has(site.value)) return
    seen.add(site.value)
    spec.check(site, context, state.defer)
  }
  return nativeRule<SiteState>({
    name: spec.name,
    on: spec.xWebhooks ? [...spec.kinds, DOCUMENT] : spec.kinds,
    families: spec.families,
    documentationUrl: spec.documentationUrl,
    ...(spec.options === undefined ? {} : { options: spec.options }),
    create: () => new SiteState(),
    finalize: (state) => {
      for (const work of state.pending) work()
    },
    check(node, context, state) {
      const version = (state.version ??= specVersionOf(context))
      if (node.kind === DOCUMENT) {
        for (const site of xWebhookSites(node, context, kinds, version)) once(site, context, state)
        return
      }
      const value = node.value
      /* v8 ignore next -- the model's nodes of the checked kinds are objects (a boolean schema is no node) */
      if (!isPlainObject(value)) return
      const first = firstOfKinds(node, kinds)
      if (first === undefined) once(new ModelSite(node, value, context, version), context, state)
      else if (first && state.seen?.has(value) !== true)
        spec.check(new ModelSite(node, value, context, version), context, state.defer)
    },
  })
}
