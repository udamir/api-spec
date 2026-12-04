// Cells and settings (design 14 §14.2): the cells a written id selects and the settings an explicit rule entry gives
// them. A vendor alias selects its versions and facets plus the rule's vendor-only facets of that vendor; a canonical
// id selects every version and regular facet, never a vendor-only one (owner decision 2026-12-04).

import { toSeverity, type SeverityOrOff } from "@fast-lint/core"
import { resolveRuleId, type RuleTarget } from "./aliases.ts"
import { VENDOR_PROFILES } from "./profiles.ts"
import type {
  Catalog,
  CatalogAlias,
  CatalogRule,
  Cell,
  CellSetting,
  Dialect,
  Origin,
  Setting,
  Version,
  VendorFacet,
} from "./types.ts"

/** A key that identifies a cell. */
export const cellKey = (cell: Cell): string => `${cell.rule}\u0000${cell.version}\u0000${cell.facet ?? ""}`

/** What separates a twin alias's id from the facet of its cells (`undefined@path-params-defined`, D-90). */
const TWIN = "@"

/**
 * True when an earlier alias of the same vendor selects the same cells: the same facets in a version both have
 * (Redocly's `path-params-defined` beside
 * `path-parameters-defined`): such a twin gets its own cells, so both vendor ids report, as the vendor does (D-90).
 */
const isTwin = (rule: CatalogRule, alias: CatalogAlias): boolean => {
  const index = rule.aliases.indexOf(alias)
  const facets = JSON.stringify(alias.facets)
  return rule.aliases
    .slice(0, Math.max(index, 0))
    .some(
      (other) =>
        other.vendor === alias.vendor &&
        JSON.stringify(other.facets) === facets &&
        other.versions.some((version) => alias.versions.includes(version)),
    )
}

/** The twin alias id a cell's facet names (`<facet>@<alias>`); undefined for the cells every alias shares. */
export const twinAliasOf = (facet: string | null): string | undefined => {
  if (facet === null) return undefined
  const at = facet.indexOf(TWIN)
  return at < 0 ? undefined : facet.slice(at + 1)
}

/** A cell's facet without its twin alias (what implementations are asked for). */
export const plainFacet = (facet: string | null): string | null => {
  if (facet === null || !facet.includes(TWIN)) return facet
  const plain = facet.slice(0, facet.indexOf(TWIN))
  return plain === "" ? null : plain
}

/**
 * The vendor-only facet a cell's facet names (`x-webhooks`, or `x-webhooks:<facet>` for the part of an alias that
 * covers some of the rule's facets), with that facet; undefined for a regular facet. A twin alias's suffix is ignored.
 */
export const vendorFacetOf = (
  rule: CatalogRule,
  cellFacet: string | null,
): { readonly facet: VendorFacet; readonly part: string | null } | undefined => {
  const facet = plainFacet(cellFacet)
  if (facet === null) return undefined
  const separator = facet.indexOf(":")
  const name = separator < 0 ? facet : facet.slice(0, separator)
  const found = rule.vendorFacets.find((item) => item.name === name)
  return found === undefined ? undefined : { facet: found, part: separator < 0 ? null : facet.slice(separator + 1) }
}

/**
 * The vendor-only cells an alias selects: each vendor facet of its vendor, in the versions both have; per facet of
 * the alias when it names some (`x-webhooks:<facet>`), so two aliases of one rule have their own vendor cells.
 */
const vendorCells = (rule: CatalogRule, alias: CatalogAlias, versions: readonly Version[]): Cell[] =>
  rule.vendorFacets
    .filter((facet) => facet.vendor === alias.vendor)
    .flatMap((facet) => {
      const names = alias.facets === null ? [facet.name] : alias.facets.map((part) => `${facet.name}:${part}`)
      return facet.versions
        .filter((version) => versions.includes(version))
        .flatMap((version) => names.map((name) => ({ rule: rule.id, version, facet: name })))
    })

/** The cells of a target, restricted to `versions` when given; a twin alias's cells carry its id (D-90). */
export const targetCells = (target: RuleTarget, versions?: readonly Version[]): Cell[] => {
  const { rule, alias } = target
  const within = (version: Version): boolean => versions === undefined || versions.includes(version)
  const own = (alias?.versions ?? rule.versions).filter(within)
  const facets: readonly (string | null)[] = alias?.facets ?? (rule.facets.length > 0 ? rule.facets : [null])
  const cells = own.flatMap((version) => facets.map((facet) => ({ rule: rule.id, version, facet })))
  if (alias === null) return cells
  const all = [...cells, ...vendorCells(rule, alias, own)]
  return isTwin(rule, alias) ? all.map((cell) => ({ ...cell, facet: [cell.facet, alias.id].join(TWIN) })) : all
}

/** What a configuration says about a written id. */
export interface SettingInput {
  /** A severity name or number, a boolean (Spectral: true is warn, false off), or `off`. */
  readonly severity: unknown
  readonly options?: Readonly<Record<string, unknown>>
  readonly strength: Setting["strength"]
  /** The configuration file or preset the setting comes from. */
  readonly layer: string
}

const originOf = (target: RuleTarget, layer: string): Origin => ({
  vendor: target.alias?.vendor ?? "fast-lint",
  layer,
  alias: target.alias?.id ?? null,
})

/** The setting a target gets from an input: the profile and display id follow the alias it was written as. */
export const targetSetting = (target: RuleTarget, input: SettingInput): Setting => {
  const severity: SeverityOrOff = toSeverity(input.severity)
  return {
    enabled: severity !== -1,
    severity,
    options: input.options ?? {},
    profile: target.alias === null ? "native" : VENDOR_PROFILES[target.alias.vendor],
    displayId: target.alias?.id ?? target.rule.id,
    strength: input.strength,
    origin: originOf(target, input.layer),
  }
}

/** The cell settings of a target. */
export const targetSettings = (target: RuleTarget, setting: Setting, versions?: readonly Version[]): CellSetting[] =>
  targetCells(target, versions).map((cell) => ({ cell, setting }))

/**
 * The cell settings of an id written in a configuration of `dialect` (`rules: { <id>: <severity> }`); undefined when
 * the id is not a catalog id of that dialect (a custom rule).
 */
export const explicitSettings = (
  catalog: Catalog,
  dialect: Dialect,
  id: string,
  input: Omit<SettingInput, "strength">,
): CellSetting[] | undefined =>
  resolveRuleId(catalog, dialect, id)?.targets.flatMap((target) =>
    targetSettings(target, targetSetting(target, { ...input, strength: "explicit" })),
  )
