// `--compat` (design 14 §14.3, D-54): `spectral` and `redocly` give every cell where the rule has that vendor's alias
// the vendor's profile and id; `vacuum` only vacuum's ids as display ids (no vacuum profile); `native` the native
// profile everywhere (display ids unchanged); `auto` leaves each cell's profile as the layer that set it chose.

import type { Catalog, CatalogAlias, CatalogRule, Cell, CellSetting, CompatMode, Setting } from "./types.ts"

/** The alias of `vendor` that covers a cell (a vendor-only cell: any alias of its vendor with the version). */
export const coveringAlias = (
  rule: CatalogRule,
  cell: Cell,
  vendor: CatalogAlias["vendor"],
): CatalogAlias | undefined => {
  const vendorFacet = rule.vendorFacets.some((facet) => facet.name === cell.facet)
  return rule.aliases.find(
    (alias) =>
      alias.vendor === vendor &&
      alias.versions.includes(cell.version) &&
      (vendorFacet || alias.facets === null || (cell.facet !== null && alias.facets.includes(cell.facet))),
  )
}

type Override = (rule: CatalogRule, cell: Cell, setting: Setting) => Setting | undefined

const vendorOverride =
  (vendor: "spectral" | "redocly"): Override =>
  (rule, cell, setting) => {
    const alias = coveringAlias(rule, cell, vendor)
    return alias === undefined ? undefined : { ...setting, profile: vendor, displayId: alias.id }
  }

const OVERRIDES: Readonly<Record<Exclude<CompatMode, "auto">, Override>> = {
  spectral: vendorOverride("spectral"),
  redocly: vendorOverride("redocly"),
  vacuum: (rule, cell, setting) => {
    const alias = coveringAlias(rule, cell, "vacuum")
    return { ...setting, displayId: alias?.id ?? setting.displayId }
  },
  native: (_rule, _cell, setting) => ({ ...setting, profile: "native" }),
}

/** The settings under a compat mode, and one note per rule that has no implementation of that vendor and keeps its own. */
export const applyCompat = (
  catalog: Catalog,
  settings: readonly CellSetting[],
  compat: CompatMode,
): { readonly settings: CellSetting[]; readonly notes: string[] } => {
  if (compat === "auto") return { settings: [...settings], notes: [] }
  const override = OVERRIDES[compat]
  const kept = new Set<string>()
  const out = settings.map(({ cell, setting }) => {
    const rule = catalog.rules.get(cell.rule)
    const changed = rule === undefined ? undefined : override(rule, cell, setting)
    if (changed === undefined) kept.add(cell.rule)
    return { cell, setting: changed ?? setting }
  })
  const notes = [...kept].map((rule) => `"${rule}" has no ${compat} implementation and keeps its own profile`)
  return { settings: out, notes }
}
