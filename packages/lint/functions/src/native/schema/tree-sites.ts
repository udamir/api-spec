// The schema rules as tree rules (design chapter 16 §16.4, stage T1 of §16.8.3): a ported site rule is the v1 rule of
// `siteRule` (the model engine's, the oracle of the engine differential until T7 removes the v1 API) carrying its port
// (`NativeRule.tree`), which the tree engine runs instead. The port targets the same kinds with `once` (each object
// checked at its first visit in walk order, as `firstOfKinds` admitted), visits OpenAPI 3.0 `x-webhooks` from the
// document root (Redocly's vendor facet: the walk does not reach them) and hands the check one reused site per run, so
// a visit allocates nothing.

import {
  defineRule,
  isPlainObject,
  type FormatFamily,
  type JsonObject,
  type JsonPath,
  type NativeRule,
  type NodeView,
  type ParentView,
  type RuleContext,
  type RuleDefinition,
} from "@aspec/lint-core"
import {
  siteRule,
  specVersionIn,
  xWebhookNodes,
  type Above,
  type Checked,
  type SiteReport,
  type SiteState,
  type SpecVersion,
  type WrittenRefs,
  type XWebhookNode,
} from "./sites.ts"

/** A rule that checks each object of its kinds once, on either engine. */
export interface PortedSiteSpec {
  readonly name: string
  /** The kinds checked (format kinds). */
  readonly kinds: readonly string[]
  readonly families: readonly FormatFamily[]
  readonly documentationUrl: string
  readonly options?: Readonly<Record<string, unknown>>
  /** Also check the nodes under OpenAPI 3.0 `x-webhooks` (Redocly's vendor facet). */
  readonly xWebhooks: boolean
  /** The check uses `withRefs` (the port then records the `$ref`s written at the arrays it asks for). */
  readonly refs?: boolean
  readonly check: (site: Checked) => void
}

type Work = (site: Checked, written: WrittenRefs) => void

/** The run of a port on one document. */
export class TreeSiteRun {
  started = false
  root: unknown = undefined
  version: SpecVersion = "oas2"
  /** The objects checked under `x-webhooks`: not checked again where the walk visits them. */
  seen: WeakSet<object> | undefined = undefined
  /** The `$ref`s written at the items of the arrays a check asked for (`withRefs`), by array and index. */
  refs: Map<unknown, Map<number, string>> | undefined = undefined
  /** Work `withRefs` deferred to the end of the walk. */
  pending: (() => void)[] | undefined = undefined
  /** The site of the visited node, made at the first visit. */
  site: ViewSite | undefined = undefined
}

/** The document a node belongs to: the value of the topmost kind node above it (the data the walk crawls). */
export const documentOf = (node: NodeView): unknown => {
  let top: NodeView | ParentView = node
  for (let parent = top.parent(); parent !== undefined; parent = top.parent()) top = parent
  return top.value
}

const start = (run: TreeSiteRun, node: NodeView): void => {
  run.started = true
  run.root = documentOf(node)
  run.version = specVersionIn(run.root)
}

const reportExtras = (extras: SiteReport | undefined): SiteReport => (extras?.onKey === true ? { onKey: true } : {})

/** Where a placed site is: its value, its document path and the kind node above it (none after the walk). */
interface Place {
  readonly value: JsonObject
  readonly path: JsonPath
  readonly above?: Above | undefined
}

/** A site at a fixed document path, reporting at absolute paths: an `x-webhooks` node, or a site after the walk. */
class PlacedSite implements Checked {
  readonly value: JsonObject
  readonly path: JsonPath
  readonly #run: TreeSiteRun
  readonly #ctx: RuleContext
  readonly #above: Above | undefined

  constructor(place: Place, run: TreeSiteRun, ctx: RuleContext) {
    this.value = place.value
    this.path = place.path
    this.#run = run
    this.#ctx = ctx
    this.#above = place.above
  }

  get version(): SpecVersion {
    return this.#run.version
  }

  get root(): unknown {
    return this.#run.root
  }

  parent(): Above | undefined {
    return this.#above
  }

  report(path: JsonPath, message: string, extras?: SiteReport): void {
    this.#ctx.report({ message, at: [...this.path, ...path], ...reportExtras(extras) })
  }

  /** The walk does not visit `x-webhooks`: the `$ref`s there are the bundle's (`describe` falls back to them). */
  withRefs(_keyword: string, work: Work): void {
    work(this, () => undefined)
  }
}

/** The site of the node a port visits: one per run, updated in place before each check. */
class ViewSite implements Checked {
  node: NodeView
  /** The context of the current visit (the run's, or a vendor facet's wrapper of it). */
  ctx: RuleContext
  value: JsonObject
  readonly #run: TreeSiteRun

  constructor(run: TreeSiteRun, node: NodeView, ctx: RuleContext, value: JsonObject) {
    this.#run = run
    this.node = node
    this.ctx = ctx
    this.value = value
  }

  get version(): SpecVersion {
    return this.#run.version
  }

  get root(): unknown {
    return this.#run.root
  }

  get path(): JsonPath {
    return this.node.path
  }

  parent(): Above | undefined {
    return this.node.parent()
  }

  report(path: JsonPath, message: string, extras?: SiteReport): void {
    this.ctx.report({ message, path, ...reportExtras(extras) })
  }

  withRefs(keyword: string, work: Work): void {
    const run = this.#run
    const container = this.value[keyword]
    const refs = (run.refs ??= new Map<unknown, Map<number, string>>())
    let written = refs.get(container)
    if (written === undefined) refs.set(container, (written = new Map<number, string>()))
    const found = written
    const site = new PlacedSite({ value: this.value, path: this.path }, run, this.ctx)
    ;(run.pending ??= []).push(() => work(site, (index) => found.get(index)))
  }
}

const checkAt = (spec: PortedSiteSpec, node: NodeView, ctx: RuleContext<TreeSiteRun>): void => {
  const run = ctx.state
  const value = node.value
  /* v8 ignore next -- the walk visits kind nodes of objects only (a boolean schema is no node) */
  if (!isPlainObject(value)) return
  if (!run.started) start(run, node)
  if (run.seen?.has(value) === true) return
  let site = run.site
  if (site === undefined) run.site = site = new ViewSite(run, node, ctx, value)
  else {
    site.node = node
    site.ctx = ctx
    site.value = value
  }
  spec.check(site)
}

/** The `x-webhooks` nodes of the document, checked once each before the walk reaches the rest. */
const checkXWebhooks = (
  spec: PortedSiteSpec,
  kinds: ReadonlySet<string>,
  node: NodeView,
  ctx: RuleContext<TreeSiteRun>,
): void => {
  const run = ctx.state
  start(run, node)
  for (const item of xWebhookNodes(run.root, kinds, run.version)) {
    const seen = (run.seen ??= new WeakSet())
    if (seen.has(item.value)) continue
    seen.add(item.value)
    spec.check(placed(item, run, ctx))
  }
}

const placed = (item: XWebhookNode, run: TreeSiteRun, ctx: RuleContext): PlacedSite =>
  new PlacedSite({ value: item.value, path: item.path, above: item.node.parent() }, run, ctx)

/** Records the `$ref` written at an item of an array a check asked for. */
const recordRef = (node: NodeView, ctx: RuleContext<TreeSiteRun>): void => {
  const written = ctx.state.refs?.get(node.container)
  // `ref()` reads the written form (a path lookup): only at the items asked for
  const ref = written === undefined ? undefined : node.ref()
  if (written !== undefined && typeof node.key === "number" && ref !== undefined) written.set(node.key, ref.written)
}

/** The tree-rule port of a site rule. */
export const siteTree = (spec: PortedSiteSpec): RuleDefinition<TreeSiteRun> => {
  const kinds = new Set(spec.kinds)
  return defineRule<TreeSiteRun>({
    id: spec.name,
    severity: "warn",
    kinds: spec.kinds,
    once: true,
    create: () => new TreeSiteRun(),
    visit: (node, ctx) => checkAt(spec, node, ctx),
    ...(spec.refs === true ? { ref: recordRef } : {}),
    ...(spec.xWebhooks ? { paths: { openapi: { visit: (node, ctx) => checkXWebhooks(spec, kinds, node, ctx) } } } : {}),
    finalize: (ctx) => {
      for (const work of ctx.state.pending ?? []) work()
    },
  })
}

/** A site rule (the v1 rule of the model engine) carrying its tree-rule port. */
export const portedSiteRule = (spec: PortedSiteSpec): NativeRule<SiteState> => ({
  ...siteRule({ ...spec, check: (site) => spec.check(site) }),
  tree: siteTree(spec),
})
