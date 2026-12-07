// Spectral's runner for one group of `given` expressions (spectral-core `Runner#run`, `lintNode`): one walk of the
// tree matches every expression; each match calls the `then` functions of its rules on Spectral's lint targets.

import {
  isObjectLike,
  isPathPrefix,
  itemAt,
  type DocumentView,
  type InventoryView,
  type JsonPath,
  type RuleView,
  type ThenClause,
} from "@api-spec/lint-core"
import { selectField, type RunOptions } from "@api-spec/lint-query"
import type { CompatEntry, CompatGroup } from "./plan.ts"
import { failedMessage, resultParts, type Sink, threwMessage, type Tree } from "./sink.ts"
import type { LintStats } from "./types.ts"

/** What a group run shares: the function context's views, the sink, the memo and the counters. */
export interface CompatEnv {
  readonly document: DocumentView
  readonly inventory: InventoryView
  readonly sink: Sink
  readonly memo: Memo
  readonly stats: LintStats
  /**
   * The resolved tree's place keys (`Inventory#placeKey`): a memo hit at a place whose key an earlier output of the
   * same entry was given at maps every result where those were mapped, so it is not materialized again. Undefined
   * when the resolved tree is not dereferenced.
   */
  readonly placeKey?: (path: JsonPath) => string | undefined
}

interface MemoEntry {
  readonly base: JsonPath
  readonly out: readonly unknown[] | undefined
  /** Place keys of the resolved tree the output was given at; built on the first hit there. */
  places?: Set<string>
}

/** Results of memoizable functions per `then`, node object and key (design P2, O3). */
export class Memo {
  readonly #byThen = new WeakMap<ThenClause, WeakMap<object, Map<string, MemoEntry>>>()

  get(then: ThenClause, node: object, key: string): MemoEntry | undefined {
    return this.#byThen.get(then)?.get(node)?.get(key)
  }

  set(then: ThenClause, node: object, key: string, entry: MemoEntry): void {
    let byNode = this.#byThen.get(then)
    if (byNode === undefined) this.#byThen.set(then, (byNode = new WeakMap<object, Map<string, MemoEntry>>()))
    let byKey = byNode.get(node)
    if (byKey === undefined) byNode.set(node, (byKey = new Map<string, MemoEntry>()))
    byKey.set(key, entry)
  }
}

/** The function context, mutated per target as Spectral's runner does. */
interface CallContext {
  document: DocumentView
  documentInventory: InventoryView
  rule: RuleView
  path: JsonPath
}

/** A rule's call site: the group's environment, the rule, the tree its paths belong to. */
export interface Call {
  readonly env: CompatEnv
  readonly entry: CompatEntry
  readonly tree: Tree
}

const rebase = (path: JsonPath, from: JsonPath, to: JsonPath): JsonPath =>
  from !== to && isPathPrefix(from, path) ? [...to, ...path.slice(from.length)] : path

/** Spectral's `processTargetResults` input check, then one raw result per item (rebased for memo hits). */
const collect = (call: Call, then: ThenClause, out: unknown, paths: { base: JsonPath; at: JsonPath }): void => {
  const { sink } = call.env
  const { rule } = call.entry
  if (!Array.isArray(out)) {
    sink.fail(rule, call.tree, paths.at, failedMessage(then.functionName, "it returned something other than an array"))
    return
  }
  for (const item of out) {
    const parts = resultParts(item)
    if (parts === undefined) sink.fail(rule, call.tree, paths.at, failedMessage(then.functionName, "invalid result"))
    else sink.add(rule, call.tree, rebase(parts.path ?? paths.base, paths.base, paths.at), parts.message)
  }
}

const accept = (call: Call, then: ThenClause, out: unknown, path: JsonPath): void => {
  if (out === undefined) return
  if (isObjectLike(out) && "then" in out) {
    const pending: Promise<unknown> = Promise.resolve(out)
    call.env.sink.promises.push(
      pending.then(
        (results) => (results === undefined ? undefined : collect(call, then, results, { base: path, at: path })),
        (error: unknown) =>
          call.env.sink.fail(call.entry.rule, call.tree, path, failedMessage(then.functionName, error)),
      ),
    )
    return
  }
  collect(call, then, out, { base: path, at: path })
}

const isMemoOutput = (out: unknown): out is readonly unknown[] | undefined => out === undefined || Array.isArray(out)

interface MemoSlot {
  readonly node: object
  readonly key: string
}

const memoSlot = (then: ThenClause, value: unknown, path: JsonPath): MemoSlot | undefined => {
  const memoKey = then.function.memoKey
  return isObjectLike(value) && memoKey !== undefined ? { node: value, key: memoKey(path) } : undefined
}

const FAILED: unique symbol = Symbol("failed")

const callFunction = (call: Call, then: ThenClause, value: unknown, context: CallContext): unknown => {
  call.env.stats.calls++
  try {
    return then.function(value, then.functionOptions ?? null, context)
  } catch (error) {
    call.env.sink.fail(call.entry.rule, call.tree, context.path, threwMessage(then.functionName, error))
    return FAILED
  }
}

/**
 * The output of a memo hit was already given at a place of the resolved tree with the same key: its results (rebased
 * below the place, or kept where they point elsewhere) map to the same origins, so they are the same results, which
 * the de-duplication drops (a shared schema reached from many places gives its results once, not once per place).
 */
const givenBefore = (call: Call, hit: MemoEntry, path: JsonPath): boolean => {
  const placeKey = call.env.placeKey
  // the resolved group runs first, so an output hit on the resolved tree was computed there
  if (placeKey === undefined || call.tree !== "resolved") return false
  const key = placeKey(path)
  if (key === undefined) return false
  if (hit.places === undefined) {
    hit.places = new Set()
    const base = placeKey(hit.base)
    if (base !== undefined) hit.places.add(base)
  }
  if (hit.places.has(key)) return true
  hit.places.add(key)
  return false
}

const invoke = (call: Call, then: ThenClause, value: unknown, context: CallContext): void => {
  const { memo, stats } = call.env
  const path = context.path
  const slot = memoSlot(then, value, path)
  const hit = slot === undefined ? undefined : memo.get(then, slot.node, slot.key)
  if (hit !== undefined) {
    stats.memoHits++
    if (hit.out !== undefined && hit.out.length > 0 && !givenBefore(call, hit, path))
      collect(call, then, hit.out, { base: hit.base, at: path })
    return
  }
  const out = callFunction(call, then, value, context)
  if (out === FAILED) return
  if (slot !== undefined && isMemoOutput(out)) memo.set(then, slot.node, slot.key, { base: path, out })
  accept(call, then, out, path)
}

/** spectral-core `lintNode`: every `then` of the rule on every lint target of the matched node. */
const lintNode = (call: Call, matched: JsonPath, value: unknown): void => {
  const givenPath = matched.length > 0 && matched[0] === "$" ? matched.slice(1) : matched
  const { env, entry } = call
  const context: CallContext = {
    document: env.document,
    documentInventory: env.inventory,
    rule: entry.view,
    path: givenPath,
  }
  for (const then of entry.rule.then) {
    for (const target of selectField(value, then.field)) {
      context.path = target.path.length > 0 ? [...givenPath, ...target.path] : givenPath
      invoke(call, then, target.value, context)
    }
  }
}

/**
 * One match of a rule's `given` on the tree route (design chapter 16 §16.6.2): the rule's `then` functions on the lint
 * targets of the value at `path` (a fresh array), as the runner calls them for a match of the query walk.
 */
export const lintMatch = (call: Call, path: JsonPath, value: unknown): void => {
  lintNode(call, path, value)
}

/** The tree a group runs on, which compat tree it is, and the walk options. */
export interface GroupTarget {
  readonly data: unknown
  readonly tree: Tree
  readonly options: RunOptions
}

/** Runs one of Spectral's runner groups on its tree. */
export const runGroup = (group: CompatGroup, target: GroupTarget, env: CompatEnv): void => {
  if (group.expressions.length === 0) return
  const { handlers } = group
  const tree = target.tree
  const stats = group.plan.run(
    target.data,
    (expression, path, value) => {
      for (const entry of itemAt(handlers, expression)) lintNode({ env, entry, tree }, path, value)
    },
    target.options,
  )
  env.stats.visited += stats.visited
  env.stats.replayed += stats.replayed
}
