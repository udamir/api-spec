// The Spectral route (design chapter 16 §16.6.1, §16.6.2, stage T4): a Spectral rule whose every `given` expression is
// certified (`@api-spec/lint-query` `certify`) runs as a tree rule, one path tree per expression, its `then` functions
// hosted at each match as the runner calls them (compat facades, memo, async results, rule errors unchanged); the
// others stay on the fallback route (the query automaton), whose plans keep the traversal zones of Spectral's whole
// group (TR-09). Resolved rules are `follow: "resolved"` path rules on the bundle; their functions and filters read
// the value Spectral's resolved tree has at the resolved path. Only `engine: "tree"` takes the tree route: `auto` (the
// default) and `fallback` keep every Spectral rule on the query automaton, which measured faster for Spectral rulesets
// (decision D-T4-8). Routes are decided per plan (ruleset and formats) and cached with it.

import type { PathNode, PathTree, Severity, SpectralRule, TreeRule } from "@api-spec/lint-core"
import { itemAt, type NodeView } from "@api-spec/lint-core"
import { certify, pathTreeOf, type Certified, type Uncertified } from "@api-spec/lint-query"
import type { CompatEnv } from "./compat.ts"
import { lintMatch } from "./compat.ts"
import { COLLECTED_REFERENCES, CompatGroup, type CompatEntry, type RulePlan } from "./plan.ts"
import { canonicalFilter, SpectralValues } from "./spectral-values.ts"
import type { FollowOptions } from "./tree/follow-walk.ts"
import type { RefSite } from "./tree/followed.ts"
import { stableFilter } from "./tree/rules.ts"
import { runTree } from "./tree/run.ts"
import type { LintOptions } from "./types.ts"

export type EngineChoice = NonNullable<LintOptions["engine"]>

/** The Spectral rules of a plan by route. */
export interface SpectralRoutes {
  /** Tree route: rules of the resolved tree (followed path rules) and of the unresolved one, in group order. */
  readonly resolved: readonly TreeRule[]
  readonly unresolved: readonly TreeRule[]
  /** Both, for one walk of a document that is its own bundle. */
  readonly both: readonly TreeRule[]
  /** Fallback route: Spectral's runner groups without the tree rules, with the whole groups' zones. */
  readonly fallbackResolved: CompatGroup
  readonly fallbackUnresolved: CompatGroup
  /** Why each rule on the fallback route is there: its first uncertified expression and the reason. */
  readonly reasons: ReadonlyMap<SpectralRule, string>
}

type Tree = "resolved" | "unresolved"

/** A rule's expressions in its group, certified or with the reason one is not. */
interface RuleGiven {
  readonly entry: CompatEntry
  readonly certified: Certified[]
  reason: string | undefined
}

const SEVERITY_LABELS: readonly Severity[] = ["error", "warn", "info", "hint"]

/** The per-run host of the converted rules (`TreeRunInput.spectral`). */
export class SpectralHost {
  readonly env: CompatEnv
  readonly values: SpectralValues

  constructor(env: CompatEnv, values: SpectralValues) {
    this.env = env
    this.values = values
  }
}

/**
 * The host of the tree run in progress: `runTree` is synchronous and runs no other Spectral tree run inside, so the
 * converted rules read it from here instead of from each rule context.
 */
let current: SpectralHost | undefined

/** The leaf of one expression's path tree: the rule's functions at the match, after the last step's filter. */
const leafOf = (entry: CompatEntry, certified: Certified, tree: Tree): PathNode => {
  const key = certified.key
  const filter = certified.filter === undefined ? undefined : canonicalFilter(certified.filter)
  const visit = (node: NodeView): void => {
    const host = current
    /* v8 ignore next -- converted rules run only with their host */
    if (host === undefined) return
    const path = node.path
    const value = key ? node.key : host.values.valueAt(node, path, tree)
    lintMatch({ env: host.env, entry, tree }, path, value)
  }
  if (filter === undefined) return { visit }
  const when = stableFilter((node: NodeView): boolean => {
    const host = current
    /* v8 ignore next -- converted rules run only with their host */
    return host !== undefined && host.values.filter(filter, node, tree)
  })
  return { visit, when }
}

/** A Spectral rule as a tree rule: its ruleset fields, one root per certified expression. */
const treeRuleOf = (given: RuleGiven, tree: Tree): TreeRule => {
  const { rule } = given.entry
  const roots: PathTree[] = given.certified.map((certified) =>
    pathTreeOf(certified, leafOf(given.entry, certified, tree)),
  )
  return {
    ...rule,
    type: "tree",
    rule: {
      id: rule.name,
      // not read: results take the Spectral rule's severity (a rule that is off runs for its location overrides)
      severity: itemAt(SEVERITY_LABELS, Math.max(rule.severity, 0)),
      follow: tree === "resolved" ? "resolved" : "written",
      once: false,
    },
    options: {},
    families: null,
    versions: null,
    roots: { unknown: roots },
  }
}

const describe = (expression: string, reason: Uncertified | "forced"): string => `${expression}: ${reason}`

/** Certifies every expression of a group per rule (in the order the rules first appear). */
const givenOf = (group: CompatGroup, forced: boolean, engine: EngineChoice): Map<SpectralRule, RuleGiven> => {
  const byRule = new Map<SpectralRule, RuleGiven>()
  const plan = group.plan
  group.expressions.forEach((expression, i) => {
    const lowered = plan.expressions[i]
    const result = forced || lowered === undefined ? "forced" : certify(lowered, plan.covers(lowered))
    for (const entry of itemAt(group.handlers, i)) {
      let given = byRule.get(entry.rule)
      if (given === undefined) byRule.set(entry.rule, (given = { entry, certified: [], reason: undefined }))
      if (typeof result !== "string") given.certified.push(result)
      else given.reason ??= forced ? `engine ${engine}` : describe(expression, result)
    }
  })
  return byRule
}

interface Split {
  readonly tree: TreeRule[]
  readonly fallback: CompatGroup
}

/** One group's rules by route: certified rules as tree rules, the others in a group with the whole group's zones. */
interface SplitOptions {
  readonly tree: Tree
  readonly forced: boolean
  readonly engine: EngineChoice
  readonly reasons: Map<SpectralRule, string>
}

const split = (group: CompatGroup, options: SplitOptions): Split => {
  const { tree, forced, engine, reasons } = options
  const given = givenOf(group, forced, engine)
  const fallback = new CompatGroup(group.expressions)
  const rules: TreeRule[] = []
  for (const [rule, entry] of given) {
    if (entry.reason === undefined) rules.push(treeRuleOf(entry, tree))
    else reasons.set(rule, entry.reason)
  }
  group.expressions.forEach((expression, i) => {
    for (const entry of itemAt(group.handlers, i))
      if (given.get(entry.rule)?.reason !== undefined) fallback.add(expression, entry)
  })
  return { tree: rules, fallback }
}

/**
 * Whether a group's certified rules take the tree route: always with `engine: "tree"`, never with `fallback`; under
 * `auto` the unresolved group of a dereferenced document whose traversal zones the automaton would need (nimma stops
 * at the objects json-ref-resolver's dereference of the entry froze, so the automaton needs that dereference, the
 * tree route does not); the resolved group stays on the automaton, which measured faster (D-T4-8).
 */
const onTree = (plan: RulePlan, tree: Tree, engine: EngineChoice): boolean => {
  if (engine !== "auto") return engine === "tree"
  const group = tree === "resolved" ? plan.resolved : plan.unresolved
  return tree === "unresolved" && !COLLECTED_REFERENCES.has(plan.family) && group.plan.zoned
}

const build = (plan: RulePlan, engine: EngineChoice): SpectralRoutes => {
  const reasons = new Map<SpectralRule, string>()
  const resolved = split(plan.resolved, {
    tree: "resolved",
    forced: !onTree(plan, "resolved", engine),
    engine,
    reasons,
  })
  const unresolved = split(plan.unresolved, {
    tree: "unresolved",
    forced: !onTree(plan, "unresolved", engine),
    engine,
    reasons,
  })
  return {
    resolved: resolved.tree,
    unresolved: unresolved.tree,
    both: [...resolved.tree, ...unresolved.tree],
    fallbackResolved: resolved.fallback,
    fallbackUnresolved: unresolved.fallback,
    reasons,
  }
}

const cache = new WeakMap<RulePlan, Map<EngineChoice, SpectralRoutes>>()

/** The routes of a plan's Spectral rules under an engine choice (built once per plan and choice). */
export const spectralRoutes = (plan: RulePlan, engine: EngineChoice): SpectralRoutes => {
  let byEngine = cache.get(plan)
  if (byEngine === undefined) cache.set(plan, (byEngine = new Map<EngineChoice, SpectralRoutes>()))
  let routes = byEngine.get(engine)
  if (routes === undefined) byEngine.set(engine, (routes = build(plan, engine)))
  return routes
}

/** What a run of the tree route's Spectral rules needs. */
export interface SpectralTreeInput {
  readonly routes: SpectralRoutes
  readonly env: CompatEnv
  /** The bundle's data and the entry's as written (the same object for a document that is its own bundle). */
  readonly data: unknown
  readonly entry: unknown
  readonly resolvedTree: () => unknown
  /** The document is dereferenced (not ProtoAPI or GraphAPI). */
  readonly dereferenced: boolean
  /** The bundle has references the dereference replaces (else the resolved tree is the data). */
  readonly references: boolean
  readonly replay: boolean
  /** The bundle's `$ref` sites, when the host knows them (a bundle of one file). */
  readonly sites: (() => Iterable<RefSite>) | undefined
}

const run = (
  input: SpectralTreeInput,
  rules: readonly TreeRule[],
  root: unknown,
  follow: FollowOptions | undefined,
): void => {
  if (rules.length === 0) return
  const bundled = input.data !== input.entry
  const sites = input.sites
  const values = new SpectralValues({
    resolvedTree: input.resolvedTree,
    data: input.data,
    dereferenced: input.dereferenced && input.references,
    bundled,
    ...(sites === undefined ? {} : { sites }),
  })
  const host = new SpectralHost(input.env, values)
  const outer = current
  current = host
  try {
    runTree({
      rules,
      tree: undefined,
      root,
      sink: input.env.sink,
      sinkTree: "resolved",
      spectral: host,
      ...(follow === undefined ? {} : { follow }),
    })
  } finally {
    current = outer
  }
}

/**
 * Runs the tree route's Spectral rules: one walk of the bundle for both trees when the document is its own bundle;
 * otherwise the resolved rules on the bundle and the unresolved ones on the entry as written (D-26, the entry walk).
 */
export const runSpectralTree = (input: SpectralTreeInput): void => {
  const { routes, data, entry, sites } = input
  const follows = input.dereferenced && input.references
  const replay = input.replay
  if (data === entry)
    // the host knows the sites of every bundle of one file
    /* v8 ignore next */
    return run(input, routes.both, data, follows ? { replay, ...(sites === undefined ? {} : { sites }) } : undefined)
  // a bundle with content of other files was built by following references
  /* v8 ignore next */
  run(input, routes.resolved, data, follows ? { replay, entry } : undefined)
  run(input, routes.unresolved, entry, undefined)
}
