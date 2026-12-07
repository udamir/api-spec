// `aspec lint migrate --native`: each catalog rule the vendor configuration enables (its merged `config print` report)
// is set by its canonical id in `aspec-lint.yaml`, where a native implementation covers every format version it is
// enabled for, at one severity, with options the native rule accepts. The vendor's behaviour is kept as options (its
// chapter 15 pins and the options it wrote, those that differ from the native defaults); what still changes is listed.
// Every other rule stays with the vendor file the configuration keeps importing.

import { isPlainObject, type SpectralRule } from "@api-spec/lint-core"
import type {
  CatalogRule,
  ImplementationProvider,
  ImplementationRequest,
  Setting,
  Version,
} from "@api-spec/lint-rulesets"
import type { NativeRuleImplementation } from "@api-spec/lint-functions/native"
import type { ReportRule, ReportSetting } from "../layers/report.ts"
import { differencesOf } from "./differences.ts"
import type { MigrationDialect, RuleMigration } from "./types.ts"

/** What the mapping needs besides the report. */
export interface NativeContext {
  readonly rules: ReadonlyMap<string, CatalogRule>
  readonly providers: readonly ImplementationProvider[]
  readonly registry: Readonly<Record<string, readonly NativeRuleImplementation[]>>
  /** The dialect of each configuration file of the report. */
  readonly dialects: ReadonlyMap<string, MigrationDialect>
  /** True when the IR rule a vendor file enables by `id` is its own definition, not the vendor's built-in rule. */
  readonly redefined: (layer: string, id: string) => boolean
  /** True when a vendor file sets `id` per document (overrides, `apis`), which a native setting would beat. */
  readonly scoped: (layer: string, id: string) => boolean
}

const SEVERITIES = ["error", "warn", "info", "hint"] as const

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The native options that keep the vendor's behaviour: its pins and written options, minus the native defaults. */
const optionsFor = (
  implementations: readonly NativeRuleImplementation[],
  dialect: MigrationDialect,
  written: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const native = implementations.find((implementation) => implementation.profiles.includes("native"))
  const pins = native?.pins[dialect] ?? {}
  const defaults = native?.defaults ?? {}
  return Object.fromEntries(
    Object.entries({ ...pins, ...written }).filter(([name, value]) => !same(defaults[name], value)),
  )
}

const nativeSetting = (rule: CatalogRule, options: Readonly<Record<string, unknown>>): Setting => ({
  enabled: true,
  severity: 1,
  options,
  profile: "native",
  displayId: rule.id,
  strength: "explicit",
  origin: { vendor: "aspec", layer: "aspec lint migrate", alias: null },
})

/** The versions the native implementations cover for the request; a thrown error (invalid options) is its message. */
const coveredVersions = (context: NativeContext, request: ImplementationRequest): Set<Version> | string => {
  try {
    return new Set(context.providers.flatMap((provider) => provider(request)).flatMap((item) => item.versions))
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

interface Group {
  readonly rule: CatalogRule
  readonly items: readonly ReportRule[]
  readonly enabled: readonly ReportRule[]
  /** The setting of the first enabled cells. */
  readonly winner: ReportSetting
  readonly dialect: MigrationDialect
  /** The vendor-only facets (`x-webhooks`) the configuration enables: they stay the vendor's. */
  readonly vendorFacets: readonly string[]
}

/** Why a rule cannot be set natively without changing which cells run or how; undefined when it can. */
const blocker = (context: NativeContext, group: Group): string | undefined => {
  const { items, enabled } = group
  // a vendor-only facet stays the vendor's cell, and its implementation runs the whole check today: both would report
  if (group.vendorFacets.length > 0)
    return `also checks ${group.vendorFacets.join(", ")}, which only ${group.dialect} checks (vendor-specific behaviour)`
  if (enabled.some((item) => context.redefined(item.winner.layer, item.winner.id)))
    return "the configuration defines this rule itself"
  if (items.some((item) => item.settings.some((setting) => context.scoped(setting.layer, setting.id))))
    return "set per document (overrides or apis)"
  if (enabled.some((item) => item.decision === "native")) return undefined
  if (items.length > enabled.length) return "enabled for some format versions and off for others"
  const first = group.winner
  if (enabled.some((item) => item.winner.severity !== first.severity || !same(item.winner.options, first.options)))
    return "set differently per format version"
  return undefined
}

const versionsOf = (items: readonly ReportRule[]): Version[] => [...new Set(items.flatMap((item) => item.versions))]

/** The native mapping of one catalog rule (enabled by the vendor configuration). */
const migrateGroup = (context: NativeContext, group: Group): RuleMigration => {
  const { rule, enabled, dialect, winner } = group
  const vendorIds = [...new Set([...enabled.map((item) => item.winner.id), winner.id])]
  const base = { rule: rule.id, vendorIds, dialect }
  const blocked = blocker(context, group)
  if (blocked !== undefined) return { ...base, native: false, reason: blocked }
  const implementations = context.registry[rule.id] ?? []
  const options = optionsFor(implementations, dialect, winner.options)
  const versions = versionsOf(enabled)
  const facets = [...new Set(enabled.map((item) => item.facet))]
  const covered = coveredVersions(context, { rule, setting: nativeSetting(rule, options), versions, facets })
  if (typeof covered === "string") return { ...base, native: false, reason: covered }
  const missing = versions.filter((version) => !covered.has(version))
  if (missing.length > 0) {
    const reason =
      missing.length === versions.length
        ? "no native implementation"
        : `no native implementation for ${missing.join(", ")}`
    return { ...base, native: false, reason }
  }
  const severity = SEVERITIES.find((name) => name === winner.severity) ?? "warn"
  const setting = Object.keys(options).length === 0 ? { severity } : { severity, options }
  const differences = differencesOf({ rule, vendorIds, dialect, versions, options, implementations })
  return { ...base, native: true, setting, differences }
}

/** The vendor facet a report item is a cell of, if any. */
const vendorFacetOf = (rule: CatalogRule, item: ReportRule): string | undefined =>
  rule.vendorFacets.find((facet) => item.facet?.includes(facet.name) === true)?.name

/** The groups of the report: one per catalog rule the configuration enables, in report order. */
const groupsOf = (context: NativeContext, report: readonly ReportRule[]): Group[] => {
  const byRule = new Map<string, ReportRule[]>()
  for (const item of report) byRule.set(item.rule, [...(byRule.get(item.rule) ?? []), item])
  return [...byRule].flatMap(([id, all]) => {
    const rule = context.rules.get(id)
    if (rule === undefined) return []
    const facets = all.map((item) => ({ item, facet: vendorFacetOf(rule, item) }))
    const items = facets.filter(({ facet }) => facet === undefined).map(({ item }) => item)
    const enabled = items.filter((item) => item.winner.enabled)
    const vendorFacets = [
      ...new Set(facets.flatMap(({ item, facet }) => (facet !== undefined && item.winner.enabled ? [facet] : []))),
    ]
    const winner = (enabled[0] ?? all.find((item) => item.winner.enabled))?.winner
    const dialect = context.dialects.get(winner?.layer ?? "")
    return dialect === undefined || winner === undefined
      ? []
      : [{ rule, items, enabled, winner, dialect, vendorFacets }]
  })
}

/** Every catalog rule the report's configuration enables, mapped to a native setting where it can be. */
export const nativeMigrations = (context: NativeContext, report: readonly ReportRule[]): RuleMigration[] =>
  groupsOf(context, report).map((group) => migrateGroup(context, group))

/** The function names a written rule definition's checks name (`then.function`). */
const writtenFunctions = (definition: unknown): string[] => {
  const then: unknown = isPlainObject(definition) ? definition["then"] : undefined
  return (Array.isArray(then) ? then : [then]).flatMap((clause: unknown) => {
    const name = isPlainObject(clause) ? clause["function"] : undefined
    return typeof name === "string" ? [name] : []
  })
}

/**
 * The custom functions of a Spectral rule: the functions its checks call that are not core functions, by the names its
 * file writes (`definition`, a YAML or JSON rule), else by the functions' own names.
 */
export const customFunctions = (rule: SpectralRule, core: ReadonlySet<string>, definition?: unknown): string[] => {
  const written = writtenFunctions(definition)
  const names = written.length > 0 ? written : rule.then.map((clause) => clause.functionName || "anonymous function")
  return [...new Set(names.filter((name) => !core.has(name)))]
}
