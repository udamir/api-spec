// Redocly's OpenAPI 3.0 `x-webhooks` (a vendor facet, D-60, D-64) for the tree ports: the kind trees do not type the
// extension (D-57), so a port with the facet runs its kind visitors a second time in `finalize`, on the model of the
// webhooks alone (`../x-webhooks.ts`, a 3.1 document with the same components), reporting at the `x-webhooks` paths,
// as the v1 rules do. A port of a rule that checks each object once (`once`, the v1 rules' `seenSet`) skips the objects
// the walk or the replay already checked: the facet's state is the set of checked objects.

import {
  getPath,
  getString,
  isObjectLike,
  type Family,
  type JsonPath,
  type ModelNode,
  type NodeView,
  type ParentView,
  type Report,
  type ReportPlace,
  type RuleContext,
  type RuleDefinition,
  type Scope,
  type Visitor,
} from "@aspec/lint-core"
import { documentPath, inWebhooks, xWebhooksModel } from "../x-webhooks.ts"
import { referencedFrom } from "./nav.ts"

/** The facet's state: the document and the objects checked once. */
interface Facet {
  root: unknown
  readonly seen: WeakSet<object>
}

/** A model node as a parent view. */
class ModelPlace implements ParentView {
  readonly node: ModelNode

  constructor(node: ModelNode) {
    this.node = node
  }

  get value(): unknown {
    return this.node.value
  }

  get key(): string | number | undefined {
    return this.node.key
  }

  get kind(): string {
    return this.node.kind
  }

  get labels(): readonly string[] {
    return this.node.canonical
  }

  get reference(): boolean {
    return getString(this.node.value, "$ref") !== undefined
  }

  get path(): JsonPath {
    return this.node.path
  }

  parent(kind?: string): ModelPlace | undefined {
    const parent = this.node.parent(kind)
    return parent === undefined ? undefined : new ModelPlace(parent)
  }
}

/** A node of the webhooks model as the node view of a visit. */
class ModelView extends ModelPlace implements NodeView {
  readonly root: unknown
  readonly family: Family = "openapi"
  readonly version = "oas3_1"

  constructor(node: ModelNode, root: unknown) {
    super(node)
    this.root = root
  }

  get container(): unknown {
    return getPath(this.root, this.node.path.slice(0, -1))
  }

  get scope(): Scope {
    return this.node.scope
  }

  override get path(): JsonPath {
    return [...this.node.path]
  }

  get writtenPath(): JsonPath {
    return [...this.node.path]
  }

  get followed(): boolean {
    for (let node: ModelNode | undefined = this.node; node !== undefined; node = node.parent())
      if (referencedFrom(new ModelPlace(node)) !== undefined) return true
    return false
  }

  ref(): undefined {
    return undefined
  }

  prop(name: string): unknown {
    return this.node.get(name)
  }
}

/** A place of a report made at a node of the webhooks model, at its absolute path in the document. */
const placed = (place: ReportPlace, base: JsonPath): ReportPlace => {
  const { at, path, ...rest } = place
  return { ...rest, at: documentPath([...(at ?? base), ...(path ?? [])]) }
}

/** `from: "site"` of a node of the webhooks model: its `$ref` site. */
const siteOf = (view: ModelView): ReportPlace | undefined => {
  const site = referencedFrom(view)
  return site === undefined ? undefined : { at: documentPath(site.path) }
}

const remap = (report: Report, view: ModelView): Report => {
  const { from, related, ...rest } = report
  const base = view.node.path
  const site = from === "site" ? siteOf(view) : from === undefined ? undefined : placed(from, base)
  return {
    ...placed(rest, base),
    message: report.message,
    ...(site === undefined ? {} : { from: site }),
    ...(related === undefined ? {} : { related: related.map((place) => placed(place, base)) }),
  }
}

/** The context of a replayed visit: reports at the document's paths. */
const replayContext = (ctx: RuleContext<Facet>, view: ModelView): RuleContext<Facet> => ({
  options: ctx.options,
  state: ctx.state,
  profile: ctx.profile,
  report: (report) => ctx.report(remap(report, view)),
  message: (id, args) => ctx.message(id, args),
  sourceDocument: (url) => ctx.sourceDocument(url),
})

type Kinds = NonNullable<RuleDefinition["kinds"]>

/** `kinds` as a list of kinds (the rule's `visit`), not a visitor per kind. */
const isList = (kinds: Kinds): kinds is readonly string[] => Array.isArray(kinds)

/** The visitors of a port's kind targets that a node of the webhooks model matches. */
const visitorsOf = (def: RuleDefinition, node: ModelNode): Visitor[] => {
  const kinds = def.kinds
  const matches = (kind: string): boolean => kind === node.kind || node.canonical.includes(kind)
  if (kinds === undefined) return []
  if (isList(kinds)) return def.visit !== undefined && kinds.some(matches) ? [def.visit] : []
  return [...new Set(Object.entries<Visitor>(kinds).flatMap(([kind, visit]) => (matches(kind) ? [visit] : [])))]
}

/** Checks an object once: false when the walk or the replay already checked it. */
const first = (facet: Facet, value: unknown): boolean => {
  if (!isObjectLike(value) || facet.seen.has(value)) return false
  facet.seen.add(value)
  return true
}

const replay = (def: RuleDefinition, ctx: RuleContext<Facet>): void => {
  const facet = ctx.state
  const shim = xWebhooksModel(facet.root)
  if (shim === undefined) return
  const once = def.once !== false
  shim.visit((node) => {
    const visitors = visitorsOf(def, node)
    if (visitors.length === 0 || !inWebhooks(node) || (once && !first(facet, node.value))) return
    const view = new ModelView(node, shim.data)
    const context = replayContext(ctx, view)
    if (def.when !== undefined && !def.when(view, context)) return
    for (const visit of visitors) visit(view, context)
  })
}

/** A visitor that records the objects it checks once. */
const recording =
  (visit: Visitor): Visitor<Facet> =>
  (node, ctx) => {
    if (isObjectLike(node.value)) ctx.state.seen.add(node.value)
    visit(node, ctx)
  }

const recordingKinds = (def: RuleDefinition): Pick<RuleDefinition<Facet>, "kinds" | "visit"> => {
  const { kinds, visit } = def
  if (def.once === false || kinds === undefined) return {}
  if (isList(kinds)) return visit === undefined ? {} : { visit: recording(visit) }
  return { kinds: Object.fromEntries(Object.entries<Visitor>(kinds).map(([kind, item]) => [kind, recording(item)])) }
}

/** The port, also run on Redocly's `x-webhooks` of OpenAPI 3.0 documents (a stateless port: the facet owns `state`). */
export const withXWebhooks = (def: RuleDefinition): RuleDefinition<Facet> => {
  const paths = def.paths?.openapi
  const rootVisit = paths?.visit
  return {
    ...def,
    ...recordingKinds(def),
    paths: {
      ...def.paths,
      openapi: {
        ...paths,
        visit: (node, ctx: RuleContext<Facet>) => {
          ctx.state.root = node.value
          rootVisit?.(node, ctx)
        },
      },
    },
    create: (): Facet => ({ root: undefined, seen: new WeakSet() }),
    finalize: (ctx) => {
      replay(def, ctx)
      def.finalize?.(ctx)
    },
  }
}
