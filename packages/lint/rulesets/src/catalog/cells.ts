// Cells and settings (design 14 §14.2): the cells a written id selects and the settings an explicit rule entry gives
// them. A vendor alias selects its versions and facets plus the rule's vendor-only facets of that vendor; a canonical
// id selects every version and regular facet, never a vendor-only one (owner decision 2026-12-04).

import { toSeverity, type SeverityOrOff } from "@fast-lint/core"
import { resolveRuleId, type RuleTarget } from "./aliases.ts"
import { VENDOR_PROFILES } from "./profiles.ts"
import type { Catalog, Cell, CellSetting, Dialect, Origin, Setting, Version } from "./types.ts"

/** A key that identifies a cell. */
export const cellKey = (cell: Cell): string => `${cell.rule}\u0000${cell.version}\u0000${cell.facet ?? ""}`

/** The cells of a target, restricted to `versions` when given. */
export const targetCells = (target: RuleTarget, versions?: readonly Version[]): Cell[] => {
  const { rule, alias } = target
  const within = (version: Version): boolean => versions === undefined || versions.includes(version)
  const own = (alias?.versions ?? rule.versions).filter(within)
  const facets: readonly (string | null)[] = alias?.facets ?? (rule.facets.length > 0 ? rule.facets : [null])
  const cells = own.flatMap((version) => facets.map((facet) => ({ rule: rule.id, version, facet })))
  if (alias === null) return cells
  const vendorCells = rule.vendorFacets
    .filter((facet) => facet.vendor === alias.vendor)
    .flatMap((facet) =>
      facet.versions
        .filter((version) => own.includes(version))
        .map((version) => ({ rule: rule.id, version, facet: facet.name })),
    )
  return [...cells, ...vendorCells]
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
