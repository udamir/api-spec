// The v1 adapter (design chapter 16 §16.8.1, stage T0): a native rule of the v1 API (`NativeRule`: `on`, `when`,
// `check(node, context, state)`, `create`, `finalize`) as a tree rule, for the rules without a tree-rule port (since
// stage T7: Arazzo's rules, Redocly's configurable rules, declarative kind rules, the buf rules' document route and
// third-party v1 rules). Each visit hands the rule the walk's frame of the node, which is a `ModelNode` (one per (value,
// kind, scope) visit, kept valid after the call); the context is the native one, reporting into the run's sink.

import {
  errorMessage,
  type DocumentView,
  type JsonPath,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
  type NodeView,
  type RuleContext,
  type TreeRule,
} from "@api-spec/lint-core"
import type { Bundle } from "@api-spec/lint-resolver"
import { extrasOf, pathOf, placePath, referencedFrom } from "../native-context.ts"
import { resolvedValues, type HostSites } from "../resolved-values.ts"
import { RuleCtx, type ReportEnv } from "./context.ts"

/** What v1 rules read beyond the walk: the document view, the bundle, the model index and the Arazzo sources. */
export class V1Host {
  readonly document: DocumentView
  readonly bundle: Bundle
  /** Every node of a kind: the model's index, built on demand (`NativeRuleContext.nodes`). */
  readonly nodes: (kind: string) => readonly ModelNode[]
  readonly sourceDocuments: ReadonlyMap<string, unknown> | undefined
  /** The reference graph's `$ref` sites of the bundle, for values by need. */
  readonly sites: HostSites | undefined

  constructor(
    init: Omit<V1Host, "sourceDocuments" | "sites"> & {
      readonly sourceDocuments?: ReadonlyMap<string, unknown>
      readonly sites?: HostSites | undefined
    },
  ) {
    this.document = init.document
    this.bundle = init.bundle
    this.nodes = init.nodes
    this.sourceDocuments = init.sourceDocuments
    this.sites = init.sites
  }
}

const EMPTY: JsonPath = []

/** One v1 rule's run: its state, its native context, the node being checked and a deferred `create` failure. */
class V1Run {
  readonly rule: NativeRule
  state: unknown = undefined
  current: ModelNode | undefined = undefined
  context: NativeRuleContext | undefined = undefined
  /** `create` threw: reported when the run starts (`TreeRule.start`), where it has its sink. */
  createError: { readonly error: unknown } | undefined = undefined

  constructor(rule: NativeRule) {
    this.rule = rule
    try {
      this.state = rule.create?.()
    } catch (error) {
      this.createError = { error }
    }
  }
}

const sourceDocumentOf =
  (documents: ReadonlyMap<string, unknown>) =>
  (url: string): unknown =>
    documents.get(url)

/** The native context of a v1 run, over the tree run's sink. */
const nativeContext = (run: V1Run, env: ReportEnv, host: V1Host): NativeRuleContext => {
  const rule = run.rule
  return {
    report: (report) => {
      const path = placePath(report, run.current)
      if (typeof report.message !== "string") env.sink.fail(rule, env.tree, path, "report() needs a message string")
      else {
        const extras = extrasOf(report, run.current)
        env.sink.push({ rule, path, message: report.message, tree: env.tree, error: false, extras })
      }
    },
    options: rule.options,
    document: host.document,
    nodes: (kind) => host.nodes(kind),
    root: env.root,
    referencedFrom,
    unresolvedReferences: () => host.bundle.unresolved,
    ...(host.sourceDocuments === undefined ? {} : { sourceDocument: sourceDocumentOf(host.sourceDocuments) }),
    ...(env.tree === "model-raw"
      ? {
          writtenRef: (at: ModelNode | JsonPath) => host.bundle.writtenRef(pathOf(at)),
          resolvedValues: () => resolvedValues(env.root, host.document.data, host.sites),
        }
      : {}),
  }
}

const failed = (run: V1Run, env: ReportEnv, stage: string, error: unknown): void => {
  env.sink.fail(run.rule, env.tree, run.current?.path ?? EMPTY, `${stage} threw an exception: ${errorMessage(error)}`)
}

/** The run's native context (built on first use) after reporting a deferred `create` failure. */
const prepared = (ctx: RuleContext): { run: V1Run; env: ReportEnv; context: NativeRuleContext } | undefined => {
  if (!(ctx instanceof RuleCtx) || !(ctx.state instanceof V1Run) || !(ctx.env.v1 instanceof V1Host)) return undefined
  const run = ctx.state
  const env = ctx.env
  if (run.createError !== undefined) {
    failed(run, env, "create", run.createError.error)
    run.createError = undefined
  }
  run.context ??= nativeContext(run, env, ctx.env.v1)
  return { run, env, context: run.context }
}

const check = (_node: NodeView, ctx: RuleContext): void => {
  const p = prepared(ctx)
  if (p === undefined) return
  const frame = p.env.view.frame
  /* v8 ignore next -- v1 rules run on kind targets: every node they visit has a frame */
  if (frame === null) return
  const { run, env, context } = p
  run.current = frame
  const rule = run.rule
  try {
    if (rule.when === undefined || rule.when(frame)) rule.check?.(frame, context, run.state)
  } catch (error) {
    failed(run, env, "check", error)
  }
}

const finalize = (ctx: RuleContext): void => {
  const p = prepared(ctx)
  if (p === undefined) return
  const { run, env, context } = p
  run.current = undefined
  try {
    run.rule.finalize?.(run.state, context)
  } catch (error) {
    failed(run, env, "finalize", error)
  }
}

const ports = new WeakMap<NativeRule, TreeRule>()
const checks = new WeakMap<NativeRule, TreeRule>()

/** A v1 rule's `check` as a tree rule: its kinds with every (value, kind, scope) node visited. */
const checkRule = (rule: NativeRule): TreeRule => ({
  ...rule,
  type: "tree",
  rule: {
    id: rule.name,
    severity: "warn",
    kinds: rule.on ?? [],
    once: false,
    create: () => new V1Run(rule),
    visit: check,
    finalize,
  },
  versions: null,
  start: (ctx) => void prepared(ctx),
})

/**
 * A native rule as a tree rule (one per rule object): its port when it carries one (`NativeRule.tree`) unless `v1`
 * asks for its v1 form, else its `check` through the adapter.
 */
export const adaptNative = (rule: NativeRule, v1 = false): TreeRule => {
  const port = rule.tree
  const cache = port === undefined || v1 ? checks : ports
  let tree = cache.get(rule)
  if (tree === undefined) {
    tree =
      port === undefined || v1
        ? checkRule(rule)
        : { ...rule, type: "tree", rule: port, versions: port.versions ?? null }
    cache.set(rule, tree)
  }
  return tree
}

const lists = new WeakMap<readonly NativeRule[], readonly TreeRule[]>()
const v1Lists = new WeakMap<readonly NativeRule[], readonly TreeRule[]>()

/**
 * The tree rules of a list of native rules (one list per list object, so its program is compiled once): their ports,
 * or with `v1` their v1 forms (the document route's rules, which run their `check`).
 */
export const adaptNatives = (rules: readonly NativeRule[], v1 = false): readonly TreeRule[] => {
  const cache = v1 ? v1Lists : lists
  let list = cache.get(rules)
  if (list === undefined) cache.set(rules, (list = rules.map((rule) => adaptNative(rule, v1))))
  return list
}
