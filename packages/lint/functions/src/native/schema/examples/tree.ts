// The example rules as tree rules (design chapter 16 §16.2.5): validation visitors over the document's example
// validator of the run (`ctx.examples`, one per document and options, memoized per source location and shared by every
// rule). A rule targets its site kinds with `once` (each object checked at its first visit in walk order, the site's
// scope that visit's), visits OpenAPI 3.0 `x-webhooks` from the document root (Redocly's vendor facet: the walk does
// not reach them) and reports each result at its written path. The closed views read every schema position of the
// document: the engine finds them with a walk of its own on the first request, so a rule validates at the visit.

import {
  defineRule,
  isPlainObject,
  type NativeRule,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "@aspec/lint-core"
import {
  exampleValidator,
  holdsExamples,
  type ExampleValidator,
  type ExampleValidatorOptions,
} from "@aspec/jv/examples"
import { portRule } from "../implementation.ts"
import { specVersionIn, xWebhookNodes, type SpecVersion, type XWebhookNode } from "../sites.ts"
import { documentOf } from "../tree-sites.ts"
import { SITE_KINDS, type ExampleRuleSpec, type ExampleSite } from "./shared.ts"

/** The run of a rule on one document. */
export class ExampleRun {
  started = false
  root: unknown = undefined
  version: SpecVersion = "oas2"
  /** The document's example validator for the rule's semantics, from the first site that holds examples. */
  validator: ExampleValidator | undefined = undefined
  /** The objects checked under `x-webhooks`: not checked again where the walk visits them. */
  seen: WeakSet<object> | undefined = undefined
}

const start = (run: ExampleRun, node: NodeView): void => {
  if (run.started) return
  run.started = true
  run.root = documentOf(node)
  run.version = specVersionIn(run.root)
}

/** The run's validator: the engine's (`ctx.examples`), else one of the document for hosts without it. */
const validatorOf = (spec: ExampleRuleSpec, ctx: RuleContext<ExampleRun>): ExampleValidator => {
  const run = ctx.state
  if (run.validator !== undefined) return run.validator
  const options: ExampleValidatorOptions = {
    semantics: spec.vendor ? "redocly" : "native",
    version: run.version,
    closed: spec.closed,
  }
  run.validator = ctx.examples?.(options) ?? exampleValidator(run.root, options)
  return run.validator
}

/** Validates the rule's items of a site and reports the results (Redocly: `from` the site). */
const check = (spec: ExampleRuleSpec, site: ExampleSite, ctx: RuleContext<ExampleRun>): void => {
  const validator = validatorOf(spec, ctx)
  const from = spec.vendor ? { at: site.path } : undefined
  for (const item of spec.items(validator, site))
    for (const result of validator.validate(item))
      ctx.report({
        message: result.message,
        at: result.path,
        ...(result.onKey ? { onKey: true } : {}),
        ...(result.suggest === undefined ? {} : { suggest: result.suggest }),
        ...(from === undefined ? {} : { from }),
      })
}

const visitSite = (spec: ExampleRuleSpec, node: NodeView, ctx: RuleContext<ExampleRun>): void => {
  const value = node.value
  const kind = SITE_KINDS.get(node.kind)
  /* v8 ignore next -- the rule visits its site kinds only, and their nodes are objects */
  if (kind === undefined || !isPlainObject(value)) return
  if (!holdsExamples(kind, value)) return
  const run = ctx.state
  if (run.seen?.has(value) === true) return
  start(run, node)
  const parent = () => node.parent()
  check(spec, { kind, value, path: node.path, version: run.version, scope: node.scope, parent }, ctx)
}

const webhookSite = (item: XWebhookNode, run: ExampleRun): ExampleSite | undefined => {
  const kind = SITE_KINDS.get(item.node.kind)
  /* v8 ignore next -- the nodes are of the rule's site kinds */
  if (kind === undefined) return undefined
  if (!holdsExamples(kind, item.value)) return undefined
  const { value, path, node } = item
  return { kind, value, path, version: run.version, scope: node.scope, parent: () => node.parent() }
}

/** The `x-webhooks` sites of the document, checked once each before the walk reaches the rest. */
const visitXWebhooks = (
  spec: ExampleRuleSpec,
  kinds: ReadonlySet<string>,
  node: NodeView,
  ctx: RuleContext<ExampleRun>,
): void => {
  const run = ctx.state
  start(run, node)
  for (const item of xWebhookNodes(run.root, kinds, run.version)) {
    const seen = (run.seen ??= new WeakSet())
    if (seen.has(item.value)) continue
    seen.add(item.value)
    const site = webhookSite(item, run)
    if (site !== undefined) check(spec, site, ctx)
  }
}

/** The tree rule of an example rule. */
const exampleTree = (spec: ExampleRuleSpec): RuleDefinition<ExampleRun> => {
  const kinds = new Set(spec.kinds)
  return defineRule<ExampleRun>({
    id: spec.name,
    severity: "warn",
    kinds: spec.kinds,
    once: true,
    create: () => new ExampleRun(),
    visit: (node, ctx) => visitSite(spec, node, ctx),
    ...(spec.xWebhooks ? { paths: { openapi: { visit: (node, ctx) => visitXWebhooks(spec, kinds, node, ctx) } } } : {}),
  })
}

/** The IR rule of an example rule. */
export const exampleRule = (spec: ExampleRuleSpec): NativeRule =>
  portRule({
    name: spec.name,
    families: spec.families,
    documentationUrl: spec.documentationUrl,
    options: spec.options,
    tree: exampleTree(spec),
  })
