// The engine route of each native rule (design chapter 16 §16.6.1, stage T1): `engine: "model"` crawls the model with
// every rule's v1 `check` (except rules with `route: "tree"`, which have none: declarative path rules, stage T5); `"tree"` runs every rule on the tree engine's walk (its tree-rule port, else `check` through
// the v1 adapter); `"auto"` runs every rule on the tree engine except those whose `route` is `"model"`, so the model is
// crawled only when such a rule is active. The lists are cached per rule list (a plan's), because the tree engine
// compiles one program per rule list object.

import type { NativeRule } from "@aspec/lint-core"
import type { LintOptions } from "./types.ts"

export type EngineChoice = NonNullable<LintOptions["engine"]>

export interface Routes {
  /** Run on the tree engine's walk. */
  readonly tree: readonly NativeRule[]
  /** Run on the model crawl. */
  readonly model: readonly NativeRule[]
}

const NO_RULES: readonly NativeRule[] = []

/** The rules the model crawls under an engine choice (rules with `route: "tree"` never: they have no v1 form). */
const onModel = (rule: NativeRule, engine: EngineChoice): boolean =>
  engine === "model" ? rule.route !== "tree" : rule.route === "model"

const build = (rules: readonly NativeRule[], engine: EngineChoice): Routes => {
  if (engine === "tree") return { tree: rules, model: NO_RULES }
  const model = rules.filter((rule) => onModel(rule, engine))
  if (model.length === rules.length) return { tree: NO_RULES, model: rules }
  return model.length === 0
    ? { tree: rules, model: NO_RULES }
    : { tree: rules.filter((r) => !onModel(r, engine)), model }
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
