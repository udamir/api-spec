// Kind subscriptions (design 02 §2.7 points 2–3): one crawl of the model, each distinct node once; at each node the
// rules subscribed to its format kind or one of its canonical kinds run; finalizers report after the crawl.

import {
  errorMessage,
  type DocumentView,
  type JsonPath,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
} from "@fast-lint/core"
import type { Model } from "@fast-lint/model"
import type { Bundle } from "@fast-lint/resolver"
import { extrasOf, pathOf, placePath, referencedFrom } from "./native-context.ts"
import type { Sink, Tree } from "./sink.ts"
import type { LintStats } from "./types.ts"

interface Subscription {
  readonly rule: NativeRule
  readonly context: NativeRuleContext
  state: unknown
  /** The node being checked: the default place of a report. */
  current: ModelNode | undefined
  /** The node the rule last ran on, so a node with several subscribed kinds is checked once. */
  last: ModelNode | undefined
}

export interface NativeEnv {
  readonly model: Model
  /** The data the model was built on: the bundle, or the resolved tree. */
  readonly root: unknown
  readonly bundle: Bundle
  readonly tree: Tree
  readonly document: DocumentView
  readonly sink: Sink
  readonly stats: LintStats
  /** The documents an Arazzo entry's source descriptions name, by `url` as written (`LintOptions.sourceDocuments`). */
  readonly sourceDocuments?: ReadonlyMap<string, unknown>
}

const EMPTY: JsonPath = []
const NONE: readonly Subscription[] = []

const sourceDocumentOf =
  (documents: ReadonlyMap<string, unknown>) =>
  (url: string): unknown =>
    documents.get(url)

const subscribe = (rule: NativeRule, env: NativeEnv): Subscription => {
  const subscription: Subscription = {
    rule,
    state: undefined,
    current: undefined,
    last: undefined,
    context: {
      report: (report) => {
        const path = placePath(report, subscription.current)
        if (typeof report.message !== "string") env.sink.fail(rule, env.tree, path, "report() needs a message string")
        else {
          const extras = extrasOf(report, subscription.current)
          env.sink.push({ rule, path, message: report.message, tree: env.tree, error: false, extras })
        }
      },
      options: rule.options,
      document: env.document,
      nodes: (kind) => env.model.nodes(kind),
      root: env.root,
      referencedFrom,
      unresolvedReferences: () => env.bundle.unresolved,
      ...(env.sourceDocuments === undefined ? {} : { sourceDocument: sourceDocumentOf(env.sourceDocuments) }),
      // the bundle's paths: the resolved tree has no references written in it
      ...(env.tree === "model-raw"
        ? { writtenRef: (at: ModelNode | JsonPath) => env.bundle.writtenRef(pathOf(at)) }
        : {}),
    },
  }
  return subscription
}

/** Runs one stage of a rule (`create`, `when` + `check`, `finalize`); an exception becomes the rule's `rule-error`. */
const guarded = (subscription: Subscription, env: NativeEnv, stage: string, run: () => void): void => {
  try {
    run()
  } catch (error) {
    env.sink.fail(
      subscription.rule,
      env.tree,
      subscription.current?.path ?? EMPTY,
      `${stage} threw an exception: ${errorMessage(error)}`,
    )
  }
}

const check = (subscription: Subscription, node: ModelNode, env: NativeEnv): void => {
  if (subscription.last === node) return
  subscription.last = node
  const { rule, context } = subscription
  subscription.current = node
  guarded(subscription, env, "check", () => {
    if (rule.when === undefined || rule.when(node)) rule.check?.(node, context, subscription.state)
  })
}

const dispatchTable = (subscriptions: readonly Subscription[]): Map<string, Subscription[]> => {
  const table = new Map<string, Subscription[]>()
  for (const subscription of subscriptions) {
    for (const kind of subscription.rule.on) {
      const list = table.get(kind)
      if (list === undefined) table.set(kind, [subscription])
      else if (!list.includes(subscription)) list.push(subscription)
    }
  }
  return table
}

/** Crawls the model once for the rules, then runs their finalizers. */
export const runNative = (rules: readonly NativeRule[], env: NativeEnv): void => {
  const subscriptions = rules.map((rule) => subscribe(rule, env))
  for (const subscription of subscriptions)
    guarded(subscription, env, "create", () => {
      subscription.state = subscription.rule.create?.()
    })
  const table = dispatchTable(subscriptions)
  env.model.visit((node) => {
    env.stats.modelNodes++
    for (const subscription of table.get(node.kind) ?? NONE) check(subscription, node, env)
    for (const kind of node.canonical)
      for (const subscription of table.get(kind) ?? NONE) check(subscription, node, env)
  })
  for (const subscription of subscriptions) {
    subscription.current = undefined
    guarded(subscription, env, "finalize", () => subscription.rule.finalize?.(subscription.state, subscription.context))
  }
}
