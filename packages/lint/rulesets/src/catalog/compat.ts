// `--compat` (design 14 §14.3, D-54): `spectral` and `redocly` give every cell where the rule has that vendor's alias
// the vendor's profile and id (a setting already written in that vendor's ids stays as written); `vacuum` only
// vacuum's ids as display ids (no vacuum profile); `native` the native profile everywhere (display ids unchanged);
// `auto` leaves each cell's profile as the layer that set it chose. Given the implementations, a cell whose new
// setting none of them implements keeps its own (design 14 §14.3: only "where the rule has that implementation").

import type {
  Catalog,
  CatalogAlias,
  CatalogRule,
  Cell,
  CellSetting,
  CompatMode,
  ImplementationRequest,
  Setting,
} from "./types.ts"
import { plainFacet, vendorFacetOf } from "./cells.ts"

/** The facet of a cell an alias must cover: a regular facet, or the part of a vendor-only facet (`x-webhooks:<facet>`). */
const coveredFacet = (rule: CatalogRule, cell: Cell): { readonly facet: string | null; readonly any: boolean } => {
  const vendor = vendorFacetOf(rule, cell.facet)
  if (vendor === undefined) return { facet: plainFacet(cell.facet), any: false }
  return { facet: vendor.part, any: vendor.part === null }
}

/** The alias of `vendor` that covers a cell (a vendor-only cell: an alias of its vendor with the version and part). */
export const coveringAlias = (
  rule: CatalogRule,
  cell: Cell,
  vendor: CatalogAlias["vendor"],
): CatalogAlias | undefined => {
  const { facet, any } = coveredFacet(rule, cell)
  return rule.aliases.find(
    (alias) =>
      alias.vendor === vendor &&
      alias.versions.includes(cell.version) &&
      (any || alias.facets === null || (facet !== null && alias.facets.includes(facet))),
  )
}

type Override = (rule: CatalogRule, cell: Cell, setting: Setting) => Setting | undefined

/** The setting is in `vendor`'s profile and ids already (a composite cell keeps the vendor id it was written as). */
const inVendorIds = (rule: CatalogRule, setting: Setting, vendor: CatalogAlias["vendor"]): boolean =>
  setting.profile === vendor && rule.aliases.some((alias) => alias.vendor === vendor && alias.id === setting.displayId)

const vendorOverride =
  (vendor: "spectral" | "redocly"): Override =>
  (rule, cell, setting) => {
    if (inVendorIds(rule, setting, vendor)) return setting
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

/** Whether an implementation covers a request (absent: every setting the compat mode gives is taken). */
export type Implemented = (request: ImplementationRequest) => boolean

/** The setting a compat mode gives a cell; undefined when it keeps its own (no alias, no implementation). */
const compatSetting = (
  rule: CatalogRule | undefined,
  { cell, setting }: CellSetting,
  override: Override,
  implemented: Implemented | undefined,
): Setting | undefined => {
  if (rule === undefined) return undefined
  const changed = override(rule, cell, setting)
  if (changed === undefined || implemented === undefined) return changed
  const request = { rule, setting: changed, versions: [cell.version], facets: [plainFacet(cell.facet)] }
  return implemented(request) ? changed : undefined
}

/**
 * The settings under a compat mode, and one note per rule that has no implementation of that vendor and keeps its own:
 * no alias of the vendor, or (with `implemented`) no implementation of the new setting yet.
 */
export const applyCompat = (
  catalog: Catalog,
  settings: readonly CellSetting[],
  compat: CompatMode,
  implemented?: Implemented,
): { readonly settings: CellSetting[]; readonly notes: string[] } => {
  if (compat === "auto") return { settings: [...settings], notes: [] }
  const override = OVERRIDES[compat]
  const kept = new Set<string>()
  const out = settings.map((item) => {
    const changed = compatSetting(catalog.rules.get(item.cell.rule), item, override, implemented)
    if (changed === undefined) kept.add(item.cell.rule)
    return { cell: item.cell, setting: changed ?? item.setting }
  })
  const notes = [...kept].map((rule) => `"${rule}" has no ${compat} implementation and keeps its own profile`)
  return { settings: out, notes }
}
