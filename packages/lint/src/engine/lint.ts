// One lint of one bundle: formats, rule plan, the resolved tree only when a rule needs it, the rules on the tree
// engine, then the results pipeline (places, severities, messages, suppressions, de-duplication, order).

import {
  AspecLintError,
  getProp,
  type AbortSignalLike,
  isObject,
  type LintResult,
  type NativeRule,
  type ParsedDocument,
  type ResolvedValues,
  type RunDocument,
  type Ruleset,
} from "../core/index.ts"
import { detectableAsWritten, detectFormats } from "../model/index.ts"
import type { Bundle } from "../resolve/index.ts"
import { bundleDiagnostics, unrecognizedFormat } from "./diagnostics.ts"
import { exactFilter, type ExactFilter } from "./exact.ts"
import { documentTree, providedFor } from "./kind-tree.ts"
import { sourceIndex } from "./places.ts"
import type { FollowOptions } from "./tree/follow-walk.ts"
import { COLLECTED_REFERENCES, planFor, type Formats, type RulePlan } from "./plan.ts"
import { prepareResults } from "./prepare.ts"
import { toResult, type ReportEnv } from "./report.ts"
import { resolvedValues } from "./resolved-values.ts"
import type * as TreeRouteModule from "./tree-route.ts"
import { appendAll, overflowed, tooDeep, untilOverflow } from "./too-deep.ts"
import { Sink } from "./sink.ts"
import { byNeeds, routesOf } from "./routes.ts"
import { resultFilter } from "./suppress.ts"
import type { LintOptions, LintStats } from "./types.ts"

/** The state of one run. */
interface Run {
  readonly bundle: Bundle
  readonly entry: ParsedDocument
  readonly ruleset: Ruleset
  readonly options: LintOptions
  readonly formats: Formats
  readonly plan: RulePlan
  /** The document's references are followed (its family is not one whose references are only collected). */
  readonly dereferenced: boolean
  readonly sink: Sink
  readonly stats: LintStats
  readonly document: RunDocument
  /** The resolved tree of the bundle and its path map, built on first call. */
  readonly resolved: () => ResolvedValues
  /** The data the formats were detected on (the entry as written, or the resolved tree): the document's own format. */
  readonly detectedOn: unknown
}

const newStats = (): LintStats => ({ visited: 0, replayed: 0, calls: 0, memoHits: 0, resolved: false })

/** The formats of the ruleset the data matches; `null` when none does (unless unknown formats are ignored). */
const detect = (data: unknown, run: { ruleset: Ruleset; entry: ParsedDocument; options: LintOptions }): Formats => {
  const found = detectFormats(data, run.ruleset.formats, run.entry.source)
  return found.size === 0 && run.options.ignoreUnknownFormat !== true ? null : found
}

/** The raw root is a reference, so formats can only be detected on the resolved tree. */
const rootIsRef = (data: unknown): boolean => isObject(data) && typeof getProp(data, "$ref") === "string"

/**
 * Formats are detected on the resolved tree when a rule reads it, or the root is a `$ref`, and the entry as written
 * does not tell them (`detectableAsWritten`).
 */
const onResolvedTree = (data: unknown, plan: RulePlan, ruleset: Ruleset): boolean =>
  (plan.needsResolved || rootIsRef(data)) && !detectableAsWritten(data, ruleset.formats)

const start = (bundle: Bundle, ruleset: Ruleset, options: LintOptions): Run => {
  const entry = bundle.entry
  const base = { ruleset, entry, options }
  const stats = options.stats ?? newStats()
  let built: ResolvedValues | undefined
  const resolved = (): ResolvedValues => {
    if (built === undefined) {
      built = resolvedValues(bundle.document.data, entry.data, () => bundle.referenceSites())
      stats.resolved = true
    }
    return built
  }
  let detectedOn = entry.data
  let formats = detect(detectedOn, base)
  let plan = planFor(ruleset, formats)
  const dereferenced = !COLLECTED_REFERENCES.has(plan.family)
  if (dereferenced && bundle.hasReferences && onResolvedTree(entry.data, plan, ruleset)) {
    detectedOn = resolved().tree
    formats = detect(detectedOn, base)
    plan = planFor(ruleset, formats)
  }
  const document: RunDocument = { source: entry.source, data: entry.data, formats }
  const sink = new Sink()
  return { ...base, bundle, formats, plan, dereferenced, sink, stats, document, resolved, detectedOn }
}

/** Between stages: stop an aborted run, and give the host's event loop a turn. */
const checkpoint = async (signal: AbortSignalLike | undefined): Promise<void> => {
  if (signal === undefined) return
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (signal.aborted) throw new AspecLintError("aborted", "The lint was aborted", { cause: signal.reason })
}

/** What the native rules still load before they run (their document schemas); none once loaded. */
const loadsOf = (rules: readonly NativeRule[]): Promise<void>[] => {
  const loads: Promise<void>[] = []
  for (const rule of rules) {
    const load = rule.load?.()
    if (load !== undefined) loads.push(load)
  }
  return loads
}

/** The tree route of native rules, loaded only when a run has native rules. */
type TreeRoute = typeof TreeRouteModule

const treeRoute = async (run: Run): Promise<TreeRoute | undefined> =>
  run.plan.native.length > 0 ? import("./tree-route.ts") : undefined

/**
 * How the walk of the bundle follows references for `follow: "resolved"` path rules: on a dereferenced document with
 * references, the bundle's hoisted members filtered by the entry as written; none on the resolved tree. Only a program
 * with such rules follows them, and reads the sites then.
 */
const followIn = (run: Run, tree: "model-raw" | "model-resolved"): { follow?: FollowOptions } => {
  if (tree !== "model-raw" || !run.dereferenced || !run.bundle.hasReferences) return {}
  const replay = run.options.replay !== false
  if (run.bundle.bundled) return { follow: { replay, entry: run.entry.data } }
  // the reference graph knows the sites of every bundle of one file
  /* v8 ignore next */
  return { follow: { replay, sites: () => run.bundle.referenceSites() ?? [] } }
}

const runNatives = (run: Run, route: TreeRoute): void => {
  const { native } = run.plan
  const raw = run.bundle.document.data
  const needsResolved = run.dereferenced && run.bundle.hasReferences && native.some((rule) => rule.needs === "resolved")
  const resolved = needsResolved ? run.resolved().tree : raw
  const { sourceDocuments } = run.options
  const env = {
    document: run.document,
    sink: run.sink,
    bundle: run.bundle,
    kindTree: documentTree(run.detectedOn),
    modelOptions: run.options.model ?? {},
    ...(sourceDocuments === undefined ? {} : { sourceDocuments }),
    // values by need read the reference graph's sites instead of scanning the bundle (a bundle of one file)
    sites: () => run.bundle.referenceSites(),
  }
  const walk = (data: unknown, tree: "model-raw" | "model-resolved", rules: typeof native): void => {
    const routes = routesOf(rules, run.options.engine ?? "auto")
    if (routes.tree.length > 0) route.runNativeOnTree(routes.tree, { ...env, tree, root: data, ...followIn(run, tree) })
    if (routes.document.length > 0) route.runNativeOnDocument(routes.document, { ...env, tree, root: data })
  }
  if (resolved === raw) walk(raw, "model-raw", native)
  else {
    const split = byNeeds(native)
    walk(raw, "model-raw", split.raw)
    walk(resolved, "model-resolved", split.resolved)
  }
}

/** The native rules: their route loaded, what they load awaited, then run; true when the run hit the stack limit. */
const nativeStage = async (run: Run): Promise<boolean> => {
  const route = await treeRoute(run)
  if (route === undefined) return false
  const loads = loadsOf(run.plan.native)
  if (loads.length > 0) await Promise.all(loads)
  return overflowed(() => runNatives(run, route))
}

const ruleResults = (run: Run, exact: ExactFilter): LintResult[] => {
  const env: ReportEnv = {
    bundle: run.bundle,
    bundlePath: (path) => run.resolved().bundlePath(path),
    bySource: sourceIndex(run.bundle),
    overrides: run.ruleset.locationOverrides,
  }
  const filter = resultFilter(run.entry)
  const out: LintResult[] = []
  for (const raw of run.sink.results) {
    const mapped = toResult(raw, env)
    if (mapped === undefined || !filter.keep(raw.rule, mapped.result, mapped.inEntry)) continue
    if (!exact.suppresses(raw.rule, mapped.result)) out.push(mapped.result)
  }
  return out
}

/** The `unresolved-reference` results, unless an active rule reports unresolved references per site. */
const referenceResults = (run: Run): boolean => !run.plan.native.some((rule) => rule.reportsUnresolvedReferences)

/** The bundle's diagnostics, exact suppressions applied. */
const diagnostics = (run: Run, exact: ExactFilter): LintResult[] =>
  bundleDiagnostics(run.bundle, run.ruleset.parserOptions, { references: referenceResults(run) }).filter(
    (diagnostic) => !exact.suppresses(undefined, diagnostic),
  )

/** The rule stage: the rules; checkpoints around it. */
const ruleStages = async (run: Run, results: LintResult[]): Promise<void> => {
  const { signal } = run.options
  await checkpoint(signal)
  if (await nativeStage(run)) results.push(tooDeep(run.entry, "native"))
  await checkpoint(signal)
}

/** The rule results mapped and appended, the run's statistics recorded, then everything de-duplicated and sorted. */
const finish = (run: Run, exact: ExactFilter, results: LintResult[]): LintResult[] => {
  if (overflowed(() => appendAll(results, ruleResults(run, exact)))) results.push(tooDeep(run.entry, "results"))
  if (run.options.suppressions !== undefined) {
    run.stats.suppressed = exact.count
    run.stats.usedSuppressions = exact.used
  }
  return prepareResults(results)
}

/**
 * No format of the ruleset matches the document, unless a registered provider's tree covers it and a rule of the run
 * is written for the provider's family.
 */
const unrecognized = (run: Run): boolean =>
  run.formats === null && run.ruleset.formats.length > 0 && !providedFor(run.detectedOn, run.plan.native)

/**
 * Lints one bundled document with a compiled ruleset: diagnostics, and rule results at the files and paths where they
 * are written, suppressions applied, de-duplicated and sorted.
 */
export const lint = async (bundle: Bundle, ruleset: Ruleset, options: LintOptions = {}): Promise<LintResult[]> => {
  const run = untilOverflow(() => start(bundle, ruleset, options))
  if (run === undefined) return [tooDeep(bundle.entry, "formats")]
  const exact = exactFilter(options.suppressions)
  const results = diagnostics(run, exact)
  if (unrecognized(run)) results.push(unrecognizedFormat(run.entry, ruleset.formats))
  await ruleStages(run, results)
  return finish(run, exact, results)
}
