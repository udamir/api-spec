// What a catalog rule is, for `explain` and the generated rule documentation (design 14 §14.7 "Explainability"): its
// metadata, its origins (every vendor alias with its versions, facets and match class) and the presets that enable it
// with their severities per format version; and the rules a written id names (a canonical id or any vendor's id).

import { FastLintError, type SeverityOrOff } from "@fast-lint/core"
import { aliasTable } from "./aliases.ts"
import { VENDORS } from "./parse.ts"
import { PRESET_NAMES, presetSettings } from "./presets.ts"
import type {
  Catalog,
  CatalogRule,
  NativeChoice,
  RuleStatus,
  SeverityName,
  Vendor,
  VendorFacet,
  Version,
} from "./types.ts"
import { orderVersions } from "./versions.ts"

/** A vendor's id for (part of) the rule. */
export interface RuleOrigin {
  readonly vendor: Vendor
  readonly id: string
  readonly versions: readonly Version[]
  /** The facets the id covers; null: every facet. */
  readonly facets: readonly string[] | null
  /** The vendor's id covers further catalog rules. */
  readonly composite: boolean
  /** How the vendor's rule compares with the catalog rule (`reference`, `same`, `partial`, `new`, …). */
  readonly match: string
}

/** One severity of a preset, with the versions it applies to. */
export interface PresetSeverityUse {
  readonly severity: SeverityName
  readonly versions: readonly Version[]
}

/** A preset that enables the rule. */
export interface PresetUse {
  readonly preset: string
  readonly severities: readonly PresetSeverityUse[]
}

export interface RuleDescription {
  readonly id: string
  readonly summary: string
  readonly category: string
  readonly status: RuleStatus
  readonly pack: string | null
  readonly versions: readonly Version[]
  readonly facets: readonly string[]
  readonly vendorFacets: readonly VendorFacet[]
  /** The native behaviour, default severity and `fast-lint:recommended` membership (chapter 15); null for protobuf. */
  readonly native: NativeChoice | null
  /** The options as the catalog describes them (prose). */
  readonly options: string | null
  /** What each vendor's alias fixes (prose): how the vendor profiles differ. */
  readonly pins: string | null
  readonly note: string | null
  readonly origins: readonly RuleOrigin[]
  /** The catalog presets that enable the rule, in `PRESET_NAMES` order. */
  readonly presets: readonly PresetUse[]
}

export const SEVERITY_NAMES: Readonly<Record<Exclude<SeverityOrOff, -1>, SeverityName>> = {
  0: "error",
  1: "warn",
  2: "info",
  3: "hint",
}

type PresetIndex = ReadonlyMap<string, readonly PresetUse[]>

const indexes = new WeakMap<Catalog, PresetIndex>()

/** One preset's enabled severities of each rule. */
const presetUses = (catalog: Catalog, preset: string): Map<string, PresetUse> => {
  const byRule = new Map<string, Map<SeverityName, Set<Version>>>()
  for (const { cell, setting } of presetSettings(catalog, preset)) {
    if (!setting.enabled || setting.severity === -1) continue
    const severities = byRule.get(cell.rule) ?? new Map<SeverityName, Set<Version>>()
    const versions = severities.get(SEVERITY_NAMES[setting.severity]) ?? new Set<Version>()
    versions.add(cell.version)
    severities.set(SEVERITY_NAMES[setting.severity], versions)
    byRule.set(cell.rule, severities)
  }
  return new Map(
    [...byRule].map(([rule, severities]) => [
      rule,
      {
        preset,
        severities: [...severities].map(([severity, versions]) => ({ severity, versions: orderVersions(versions) })),
      },
    ]),
  )
}

/** The presets enabling each rule (computed once per catalog). */
const presetIndex = (catalog: Catalog): PresetIndex => {
  let index = indexes.get(catalog)
  if (index === undefined) {
    const uses = new Map<string, PresetUse[]>()
    for (const preset of PRESET_NAMES)
      for (const [rule, use] of presetUses(catalog, preset)) uses.set(rule, [...(uses.get(rule) ?? []), use])
    index = uses
    indexes.set(catalog, index)
  }
  return index
}

/** A catalog rule described; `more` are presets outside the catalog that enable it (`fast-lint:protoapi`). */
export const describeRule = (
  catalog: Catalog,
  rule: CatalogRule,
  more: readonly PresetUse[] = [],
): RuleDescription => ({
  id: rule.id,
  summary: rule.summary,
  category: rule.category,
  status: rule.status,
  pack: rule.pack,
  versions: rule.versions,
  facets: rule.facets,
  vendorFacets: rule.vendorFacets,
  native: rule.native,
  options: rule.options,
  pins: rule.pins,
  note: rule.note,
  origins: rule.aliases.map(({ vendor, id, versions, facets, composite, match }) => ({
    vendor,
    id,
    versions,
    facets,
    composite,
    match,
  })),
  presets: [...(presetIndex(catalog).get(rule.id) ?? []), ...more],
})

/** A rule a written id names, with the vendors whose id it is (empty: the canonical id). */
export interface RuleMatch {
  readonly rule: CatalogRule
  readonly vendors: readonly Vendor[]
}

/**
 * The catalog rules an id names: the rule of that canonical id, else every rule a vendor's id of that spelling names
 * (several for a composite id, or an id vendors use for different rules), in catalog order. An id no table has throws
 * `FastLintError("unsupported-input")`.
 */
export const rulesNamed = (catalog: Catalog, id: string): RuleMatch[] => {
  const rule = catalog.rules.get(id)
  if (rule !== undefined) return [{ rule, vendors: [] }]
  const vendors = new Map<CatalogRule, Set<Vendor>>()
  for (const vendor of VENDORS)
    for (const ref of aliasTable(catalog, vendor).get(id) ?? [])
      vendors.set(ref.rule, (vendors.get(ref.rule) ?? new Set<Vendor>()).add(vendor))
  if (vendors.size === 0) throw new FastLintError("unsupported-input", `Unknown rule "${id}"`)
  const order = [...catalog.rules.values()]
  return [...vendors]
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([named, by]) => ({ rule: named, vendors: [...by] }))
}
