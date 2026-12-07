// The route of each native rule on the tree engine (design chapter 16 §16.6.1; the model crawl is gone since stage T7):
// `engine: "tree"` runs every rule in the walk of the document's kind tree (its tree-rule port, else its v1 `check`
// through the v1 adapter); `"auto"` (and `"fallback"`) does the same except for rules with `route: "document"`, which
// run in a walk pruned to their kinds (the buf rules: their v1 functions at the document node, without the walk of the
// document; stage T6). The lists are cached per rule list (a plan's), because the tree engine compiles one program per
// rule list object.

import type { NativeRule } from "@api-spec/lint-core"
import type { LintOptions } from "./types.ts"

export type EngineChoice = NonNullable<LintOptions["engine"]>

export interface Routes {
  /** Run in the walk of the document's kind tree. */
  readonly tree: readonly NativeRule[]
  /** Run in a walk pruned to their kinds (`route: "document"`). */
  readonly document: readonly NativeRule[]
}

const NO_RULES: readonly NativeRule[] = []

/** The rules an engine choice runs in a walk pruned to their kinds. */
const onDocument = (rule: NativeRule, engine: EngineChoice): boolean => engine !== "tree" && rule.route === "document"

const build = (rules: readonly NativeRule[], engine: EngineChoice): Routes => {
  const document = rules.filter((rule) => onDocument(rule, engine))
  if (document.length === 0) return { tree: rules, document: NO_RULES }
  return document.length === rules.length
    ? { tree: NO_RULES, document: rules }
    : { tree: rules.filter((rule) => !onDocument(rule, engine)), document }
}

const routes = new WeakMap<readonly NativeRule[], Map<EngineChoice, Routes>>()

/** The routes of a rule list under an engine choice (the same lists for the same list object). */
export const routesOf = (rules: readonly NativeRule[], engine: EngineChoice): Routes => {
  let byEngine = routes.get(rules)
  if (byEngine === undefined) routes.set(rules, (byEngine = new Map<EngineChoice, Routes>()))
  let found = byEngine.get(engine)
  if (found === undefined) byEngine.set(engine, (found = build(rules, engine)))
  return found
}

/** A rule list split by the tree its rules read: the bundle (`needs: "raw"`) or the resolved tree. */
export interface ByNeeds {
  readonly raw: readonly NativeRule[]
  readonly resolved: readonly NativeRule[]
}

const needs = new WeakMap<readonly NativeRule[], ByNeeds>()

/** The rules of a list by the tree they read (the same lists for the same list object). */
export const byNeeds = (rules: readonly NativeRule[]): ByNeeds => {
  let found = needs.get(rules)
  if (found === undefined) {
    const resolved = rules.filter((rule) => rule.needs === "resolved")
    found = { raw: rules.filter((rule) => rule.needs !== "resolved"), resolved }
    needs.set(rules, found)
  }
  return found
}
