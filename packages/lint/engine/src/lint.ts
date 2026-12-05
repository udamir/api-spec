// One lint of one bundle (design 02 §2.7, §2.9): formats, rule plan, the resolved tree only when a rule needs it,
// Spectral's runner groups, kind subscriptions, then the results pipeline.

import {
  AspecLintError,
  getProp,
  isObject,
  type DocumentView,
  type JsonPath,
  type LintResult,
  type NativeRule,
  type ParsedDocument,
  type Ruleset,
} from "@aspec/lint-core"
import { buildModel, detectableAsWritten, detectFormats } from "@aspec/lint-model"
import type { RunOptions } from "@aspec/lint-query"
import { createInventory, documentView, type Bundle, type Inventory } from "@aspec/lint-resolver"
import { Memo, runGroup, type CompatEnv } from "./compat.ts"
import { bundleDiagnostics, unrecognizedFormat } from "./diagnostics.ts"
import { exactFilter, type ExactFilter } from "./exact.ts"
import { runNative } from "./native.ts"
import { sourceIndex } from "./places.ts"
import { runSpectralTree, spectralRoutes } from "./spectral-route.ts"
import type { FollowOptions } from "./tree/follow-walk.ts"
import type { RefSite } from "./tree/followed.ts"
import { COLLECTED_REFERENCES, planFor, type CompatGroup, type Formats, type RulePlan } from "./plan.ts"
import { prepareResults } from "./prepare.ts"
import { toResult, type ReportEnv } from "./report.ts"
import type * as TreeRouteModule from "./tree-route.ts"
import { appendAll, overflowed, tooDeep, untilOverflow } from "./too-deep.ts"
import { sharedNodes, targetNodes } from "./shared.ts"
import { Sink } from "./sink.ts"
import { byNeeds, routesOf } from "./routes.ts"
import { resultFilter } from "./suppress.ts"
import type { LintOptions, LintStats } from "./types.ts"
import { compatInventory } from "./view.ts"

/** The state of one run. */
interface Run {
  readonly bundle: Bundle
  readonly entry: ParsedDocument
  readonly inventory: Inventory
  readonly ruleset: Ruleset
  readonly options: LintOptions
  readonly formats: Formats
  readonly plan: RulePlan
  readonly dereferenced: boolean
  readonly sink: Sink
  readonly stats: LintStats
  readonly document: DocumentView
  readonly resolvedTree: () => unknown
}

const newStats = (): LintStats => ({ visited: 0, replayed: 0, calls: 0, memoHits: 0, modelNodes: 0, resolved: false })

/** Spectral detects formats on the resolved tree; `null` when none matches (unless unknown formats are ignored). */
const detect = (data: unknown, run: { ruleset: Ruleset; entry: ParsedDocument; options: LintOptions }): Formats => {
  const found = detectFormats(data, run.ruleset.formats, run.entry.source)
  return found.size === 0 && run.options.ignoreUnknownFormat !== true ? null : found
}

/** The raw root is a reference, so formats can only be detected on the resolved tree. */
const rootIsRef = (data: unknown): boolean => isObject(data) && typeof getProp(data, "$ref") === "string"

/**
 * Formats of a dereferenced document are Spectral's, detected on the resolved tree, which the entry as written gives
 * unless a ruleset's own format or a `$ref` object where the formats read decides (`detectableAsWritten`).
 */
const onResolvedTree = (data: unknown, plan: RulePlan, ruleset: Ruleset): boolean =>
  (plan.needsResolved || rootIsRef(data)) && !detectableAsWritten(data, ruleset.formats)

const start = (bundle: Bundle, ruleset: Ruleset, options: LintOptions): Run => {
  const entry = bundle.entry
  const inventory = createInventory(bundle)
  const base = { ruleset, entry, options }
  let formats = detect(entry.data, base)
  let plan = planFor(ruleset, formats)
  const dereferenced = !COLLECTED_REFERENCES.has(plan.family)
  if (dereferenced && onResolvedTree(entry.data, plan, ruleset)) {
    formats = detect(inventory.resolved, base)
    plan = planFor(ruleset, formats)
  }
  const resolvedTree = (): unknown => (dereferenced ? inventory.resolved : entry.data)
  const document = documentView(entry, { formats })
  const stats = options.stats ?? newStats()
  return { ...base, bundle, inventory, formats, plan, dereferenced, sink: new Sink(), stats, document, resolvedTree }
}

/** Between stages: stop an aborted run, and give the host's event loop a turn. */
const checkpoint = async (signal: AbortSignal | undefined): Promise<void> => {
  if (signal === undefined) return
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (signal.aborted) throw new AspecLintError("aborted", "The lint was aborted", { cause: signal.reason })
}

const FROZEN = (): boolean => true

/**
 * Spectral walks the entry after json-ref-resolver's dereference froze most of it; nimma's zones stop there. Only the
 * automaton needs it (the fallback route's rules of the group): the tree route has no zones.
 */
const unresolvedOptions = (run: Run, fallback: CompatGroup): RunOptions => {
  const group = run.plan.unresolved
  if (!run.dereferenced || fallback.expressions.length === 0 || !group.plan.zoned) return {}
  const { frozen } = run.inventory.entryDereference
  return { frozen: (node) => frozen.has(node) }
}

const runCompat = (run: Run): void => {
  const { plan, entry } = run
  for (const invalid of plan.invalid)
    run.sink.fail(invalid.rule, "unresolved", [], `Invalid given "${invalid.expression}": ${invalid.reason}`)
  const routes = spectralRoutes(plan, run.options.engine ?? "auto")
  const inventory = compatInventory(run)
  const env: CompatEnv = {
    document: run.document,
    inventory,
    sink: run.sink,
    memo: new Memo(),
    stats: run.stats,
    ...(run.dereferenced ? { placeKey: (path: JsonPath) => run.inventory.placeKey(path) } : {}),
  }
  if (routes.fallbackResolved.expressions.length > 0) {
    const data = run.resolvedTree()
    const replay = run.options.replay !== false && data !== entry.data
    const sites = replay ? run.inventory.referenceSites() : undefined
    // a bundle of one file: its targets from the reference graph's sites, without a walk of the tree
    const shared = !replay ? undefined : sites === undefined ? sharedNodes(data) : targetNodes(data, sites)
    // json-ref-resolver's dereference returns a frozen tree, so nimma walks it without traversal zones
    const base = { circular: true, frozen: FROZEN }
    const options = shared === undefined ? base : { ...base, shared: (node: object) => shared.has(node) }
    runGroup(routes.fallbackResolved, { data, tree: "resolved", options }, env)
  }
  runGroup(
    routes.fallbackUnresolved,
    { data: entry.data, tree: "unresolved", options: unresolvedOptions(run, routes.fallbackUnresolved) },
    env,
  )
  runSpectralTree({
    routes,
    env,
    data: run.bundle.document.data,
    entry: entry.data,
    resolvedTree: run.resolvedTree,
    dereferenced: run.dereferenced,
    references: run.inventory.dereferences,
    replay: run.options.replay !== false,
    sites: sitesOf(run),
  })
}

/** What the native rules still load before they run (their document schemas, stage T3); none once loaded. */
const loadsOf = (rules: readonly NativeRule[]): Promise<void>[] => {
  const loads: Promise<void>[] = []
  for (const rule of rules) {
    const load = rule.load?.()
    if (load !== undefined) loads.push(load)
  }
  return loads
}

/** The tree route of native rules (`engine: "tree"` or `"auto"`), loaded only when a run has a rule on it. */
type TreeRoute = typeof TreeRouteModule

const treeRoute = async (run: Run): Promise<TreeRoute | undefined> =>
  routesOf(run.plan.native, run.options.engine ?? "auto").tree.length > 0 ? import("./tree-route.ts") : undefined

/**
 * How the walk of the bundle follows references for `follow: "resolved"` path rules: on a dereferenced document with
 * references, the bundle's hoisted members filtered by the entry as written; none on the resolved tree. Only a program
 * with such rules follows them, and reads the sites then.
 */
const followIn = (run: Run, tree: "model-raw" | "model-resolved"): { follow?: FollowOptions } => {
  if (tree !== "model-raw" || !run.dereferenced || !run.inventory.dereferences) return {}
  const replay = run.options.replay !== false
  if (run.bundle.bundled) return { follow: { replay, entry: run.entry.data } }
  // the reference graph knows the sites of every bundle of one file
  /* v8 ignore next */
  return { follow: { replay, sites: () => run.inventory.referenceSites() ?? [] } }
}

/** The `$ref` sites the reference graph found while bundling (a bundle of one file), for the followed walks. */
const sitesOf = (run: Run): (() => Iterable<RefSite>) | undefined => {
  const sites = run.inventory.referenceSites()
  return sites === undefined ? undefined : () => sites
}

const runModels = (run: Run, route: TreeRoute | undefined): void => {
  const { native } = run.plan
  if (native.length === 0) return
  const raw = run.bundle.document.data
  const resolved = native.some((rule) => rule.needs === "resolved") ? run.resolvedTree() : raw
  const formats = run.formats ?? new Set()
  const { sourceDocuments } = run.options
  const env = {
    document: run.document,
    sink: run.sink,
    stats: run.stats,
    bundle: run.bundle,
    ...(sourceDocuments === undefined ? {} : { sourceDocuments }),
    // values by need read the reference graph's sites instead of scanning the bundle (a bundle of one file)
    sites: () => run.inventory.referenceSites(),
  }
  const modelOptions = run.options.model ?? {}
  const crawl = (data: unknown, tree: "model-raw" | "model-resolved", rules: typeof native): void => {
    const routes = routesOf(rules, run.options.engine ?? "auto")
    // the tree route is loaded whenever the plan has a rule on the tree engine
    /* v8 ignore next */
    if (routes.tree.length > 0)
      route?.runNativeOnTree(routes.tree, { ...env, tree, root: data, formats, modelOptions, ...followIn(run, tree) })
    if (routes.model.length > 0)
      runNative(routes.model, { ...env, tree, root: data, model: buildModel(data, formats, modelOptions) })
  }
  if (resolved === raw) crawl(raw, "model-raw", native)
  else {
    const split = byNeeds(native)
    crawl(raw, "model-raw", split.raw)
    crawl(resolved, "model-resolved", split.resolved)
  }
}

/** The native rules: their route loaded, what they load awaited, then run; true when the run hit the stack limit. */
const nativeStage = async (run: Run): Promise<boolean> => {
  const route = await treeRoute(run)
  const loads = loadsOf(run.plan.native)
  if (loads.length > 0) await Promise.all(loads)
  return overflowed(() => runModels(run, route))
}

const ruleResults = (run: Run, exact: ExactFilter): LintResult[] => {
  const env: ReportEnv = {
    ...run,
    overrides: run.ruleset.locationOverrides,
    locations: run.options.locations,
    bySource: sourceIndex(run.bundle),
  }
  const filter = resultFilter(run.entry)
  const out: LintResult[] = []
  for (const raw of run.sink.results) {
    const mapped = toResult(raw, env)
    if (mapped === undefined || !filter.keep(raw.rule, mapped.result, mapped.document === run.entry)) continue
    if (!exact.suppresses(raw.rule, mapped.result)) out.push(mapped.result)
  }
  return out
}

/**
 * Spectral's `invalid-ref` diagnostics, unless turned off, the ruleset's diagnostics are Redocly's or an active rule
 * reports unresolved references per site.
 */
const referenceDiagnostics = (run: Run): boolean =>
  run.options.referenceDiagnostics !== "none" &&
  run.ruleset.diagnostics !== "redocly" &&
  !run.plan.native.some((rule) => rule.reportsUnresolvedReferences)

/** The bundle's diagnostics (without `invalid-ref` when a rule reports references per site), exact suppressions applied. */
const diagnostics = (run: Run, exact: ExactFilter): LintResult[] =>
  bundleDiagnostics(run.bundle, run.ruleset.parserOptions, {
    references: referenceDiagnostics(run),
    everywhere: run.ruleset.diagnostics === "redocly",
  }).filter((diagnostic) => !exact.suppresses(undefined, diagnostic))

/**
 * `engine: "model"` on a GraphAPI document with native rules fails (stage T6): the model has no GraphAPI kinds, so its
 * crawl would give no result at all; the tree engine (`auto`, `tree`) lints the document.
 */
const checkEngine = (run: Run): void => {
  if (run.options.engine === "model" && run.plan.family === "graphapi" && run.plan.native.length > 0)
    throw new AspecLintError(
      "unsupported-input",
      `${run.entry.source ?? "The document"}: GraphAPI documents have no model, so engine "model" cannot run their native rules; use engine "auto" or "tree"`,
    )
}

/** The rule stages: Spectral's groups, then the native rules and their pending promises; checkpoints between them. */
const ruleStages = async (run: Run, results: LintResult[]): Promise<void> => {
  const { signal } = run.options
  await checkpoint(signal)
  if (overflowed(() => runCompat(run))) results.push(tooDeep(run.entry, "spectral"))
  await checkpoint(signal)
  if (await nativeStage(run)) results.push(tooDeep(run.entry, "native"))
  if (run.sink.promises.length > 0) await Promise.all(run.sink.promises)
  await checkpoint(signal)
}

/** The rule results mapped and appended, the run's statistics recorded, then everything de-duplicated and sorted. */
const finish = (run: Run, exact: ExactFilter, results: LintResult[]): LintResult[] => {
  run.stats.resolved = run.inventory.isResolved
  if (overflowed(() => appendAll(results, ruleResults(run, exact)))) results.push(tooDeep(run.entry, "results"))
  if (run.options.suppressions !== undefined) {
    run.stats.suppressed = exact.count
    run.stats.usedSuppressions = exact.used
  }
  return prepareResults(results)
}

/**
 * Lints one bundled document with a compiled ruleset and returns Spectral's results: diagnostics, rule results mapped
 * to the files and nodes where they are written, suppressions applied, de-duplicated and sorted.
 */
export const lint = async (bundle: Bundle, ruleset: Ruleset, options: LintOptions = {}): Promise<LintResult[]> => {
  const run = untilOverflow(() => start(bundle, ruleset, options))
  if (run === undefined) return [tooDeep(bundle.entry, "formats")]
  checkEngine(run)
  const exact = exactFilter(options.suppressions)
  const results = diagnostics(run, exact)
  if (run.formats === null && ruleset.formats.length > 0) results.push(unrecognizedFormat(run.entry, ruleset.formats))
  await ruleStages(run, results)
  return finish(run, exact, results)
}
