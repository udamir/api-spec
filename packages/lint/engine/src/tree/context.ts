// Rule contexts (design chapter 16 §16.4.4): one object per (rule, document), created before the walk, so a visit
// allocates nothing; reports become raw results of the existing pipeline (origin mapping, ranges, suppressions, dedupe
// and sort happen there, as for native rules).

import type { ExampleValidator } from "@api-spec/jv/examples"
import {
  SEVERITY,
  type AdapterFacts,
  type BundleFacts,
  type ExamplesOptions,
  type JsonPath,
  type Options,
  type Profile,
  type Report,
  type ReportPlace,
  type RuleContext,
} from "@api-spec/lint-core"
import type { RawExtras, RawPlace, Sink, Tree } from "../sink.ts"
import type { Frame } from "./frame.ts"
import type { RuleRt } from "./rules.ts"
import { Scoped } from "./scoped.ts"
import type { View } from "./view.ts"

/** What a context reports into and reads from. */
export interface ReportEnv {
  readonly sink: Sink
  readonly tree: Tree
  readonly view: View
  /** True while the walk runs (a report's default place is the visited node; after it, the root). */
  walking: boolean
  readonly profile: Profile
  /** The documents an Arazzo entry's source descriptions name (by `url` as written). */
  readonly sourceDocuments: ReadonlyMap<string, unknown> | undefined
  /** The data walked. */
  readonly root: unknown
  /** Host data of the v1 adapter (`V1Host`), opaque here. */
  readonly v1: unknown
  /** Host data of converted Spectral rules (`SpectralHost`), opaque here. */
  readonly spectral: unknown
  /** The bundle's facts of the document (`RuleContext.bundle`; the walk of the bundle only). */
  readonly bundle: BundleFacts | undefined
  /** The document's example validator for the options (`RuleContext.examples`). */
  examples(options: ExamplesOptions): ExampleValidator
}

const EMPTY: JsonPath = []
const NO_PLACES: readonly RawPlace[] = []

/** The place a report or a related place names: `at` (default: the visited node) and `path` below it. */
const pathOf = (place: ReportPlace, env: ReportEnv): JsonPath => {
  const base = place.at ?? (env.walking ? env.view.writtenPath : EMPTY)
  return place.path === undefined || place.path.length === 0 ? base : [...base, ...place.path]
}

const rawPlace = (place: ReportPlace, env: ReportEnv): RawPlace => ({
  path: pathOf(place, env),
  location: place.location,
  onKey: place.onKey === true,
  message: place.message,
})

/** The `$ref` site the visited node was reached through. */
const siteOf = (env: ReportEnv): Frame | undefined => {
  for (let f = env.view.above; f !== null; f = f.parentNode) if (f.reference) return f
  return undefined
}

const fromOf = (from: Report["from"], env: ReportEnv): RawPlace | undefined => {
  if (from === undefined) return undefined
  if (from !== "site") return rawPlace(from, env)
  const site = env.walking ? siteOf(env) : undefined
  return site === undefined ? undefined : { path: site.path, location: undefined, onKey: false, message: undefined }
}

const hasExtras = (report: Report): boolean =>
  report.location !== undefined ||
  report.onKey === true ||
  report.from !== undefined ||
  report.related !== undefined ||
  report.suggest !== undefined ||
  report.severity !== undefined ||
  report.documentationUrl !== undefined ||
  report.range !== undefined

/** The extras of a report; undefined when it names nothing beyond its path (no allocation). */
const extrasOf = (report: Report, env: ReportEnv): RawExtras | undefined => {
  if (!hasExtras(report)) return undefined
  return {
    location: report.location,
    onKey: report.onKey === true,
    from: fromOf(report.from, env),
    related: report.related === undefined ? NO_PLACES : report.related.map((place) => rawPlace(place, env)),
    suggest: report.suggest ?? [],
    severity: report.severity === undefined ? undefined : SEVERITY[report.severity],
    documentationUrl: report.documentationUrl,
    ...(report.range === undefined ? {} : { range: report.range }),
  }
}

/** `{name}` placeholders of a message template. */
const fill = (template: string, args: Readonly<Record<string, unknown>> | undefined): string =>
  args === undefined
    ? template
    : template.replace(/\{([A-Za-z_$][\w$]*)\}/g, (all, name: string) =>
        Object.hasOwn(args, name) ? String(args[name]) : all,
      )

export class RuleCtx implements RuleContext {
  readonly rule: RuleRt
  readonly env: ReportEnv
  readonly options: Options
  /** A scoped collector's states (`RuleDefinition.scope`); undefined for other rules. */
  readonly scoped: Scoped | undefined
  #state: unknown = undefined

  constructor(rule: RuleRt, env: ReportEnv) {
    this.rule = rule
    this.env = env
    this.options = rule.ir.options
    const scope = rule.def.scope
    this.scoped =
      scope === undefined ? undefined : new Scoped({ scope, create: (o) => rule.def.create?.(o) }, this.options)
  }

  /** The collector state: the document's, or for a scoped collector the visited node's owner's. */
  get state(): unknown {
    return this.scoped === undefined ? this.#state : this.scoped.get(this.env.view, this.env.walking)
  }

  set state(state: unknown) {
    if (this.scoped === undefined) this.#state = state
    else this.scoped.set(this.env.view, this.env.walking, state)
  }

  get profile(): Profile {
    return this.env.profile
  }

  report(report: Report): void {
    const env = this.env
    const path = pathOf(report, env)
    if (typeof report.message !== "string")
      env.sink.fail(this.rule.ir, env.tree, path, "report() needs a message string")
    else
      env.sink.push({
        rule: this.rule.ir,
        path,
        message: report.message,
        tree: env.tree,
        error: false,
        extras: extrasOf(report, env),
      })
  }

  message(id: string, args?: Readonly<Record<string, unknown>>): string {
    const entry = this.rule.def.messages?.[id]
    if (entry === undefined) return id
    // a profile without its own wording (or an unknown one: profiles are an open set) gets the native message
    const byProfile: Readonly<Record<string, string | undefined>> = entry
    const own = Object.hasOwn(entry, this.env.profile) ? byProfile[this.env.profile] : undefined
    return fill(own ?? entry.native, args)
  }

  sourceDocument(url: string): unknown {
    return this.env.sourceDocuments?.get(url)
  }

  get bundle(): BundleFacts | undefined {
    return this.env.bundle
  }

  adapterFacts<F extends keyof AdapterFacts>(family: F): AdapterFacts[F] | undefined {
    return this.env.bundle?.adapterFacts?.[family]
  }

  examples(options: ExamplesOptions): ExampleValidator {
    return this.env.examples(options)
  }
}
