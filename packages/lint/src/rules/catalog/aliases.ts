// Alias tables per vendor and the resolution of a rule id written in a configuration (design 14 §14.2 "Alias
// resolution"): `.spectral.*` ids resolve through Spectral's table, `redocly.yaml` ids through Redocly's, `buf.yaml`
// through buf's, vacuum rulesets through vacuum's, api-linter configs through api-linter's; `aspec-lint.yaml` ids are
// canonical ids first, then any vendor id that is unambiguous across vendors.

import { AspecLintError } from "../../core/index.ts"
import { VENDORS } from "./parse.ts"
import type { Catalog, CatalogAlias, CatalogRule, Dialect, Vendor } from "./types.ts"

/** A vendor alias with the rule it belongs to. */
export interface AliasRef {
  readonly rule: CatalogRule
  readonly alias: CatalogAlias
}

/** One vendor's ids → the aliases they name (several for composite ids). */
export type AliasTable = ReadonlyMap<string, readonly AliasRef[]>

/** The vendors whose tables each configuration dialect reads, in order (the first table with the id wins). */
export const DIALECT_VENDORS: Readonly<Record<Exclude<Dialect, "native">, readonly Vendor[]>> = {
  spectral: ["spectral", "asyncapi-parser"],
  redocly: ["redocly"],
  vacuum: ["vacuum"],
  buf: ["buf"],
  "api-linter": ["api-linter"],
  "graphql-eslint": ["graphql-eslint"],
}

/** A catalog rule a written id selects: with the vendor alias it was written as, or null for the canonical id. */
export interface RuleTarget {
  readonly rule: CatalogRule
  readonly alias: CatalogAlias | null
}

export interface Resolution {
  readonly id: string
  /** The vendor whose alias the id is; null: the canonical id. */
  readonly vendor: Vendor | null
  readonly targets: readonly RuleTarget[]
  /** A one-line note for a canonical id that a vendor uses for more (the two composite collisions, §14.2). */
  readonly note: string | null
}

const tables = new WeakMap<Catalog, Map<Vendor, AliasTable>>()

const buildTable = (catalog: Catalog, vendor: Vendor): AliasTable => {
  const table = new Map<string, AliasRef[]>()
  for (const rule of catalog.rules.values())
    for (const alias of rule.aliases.filter((item) => item.vendor === vendor)) {
      const refs = table.get(alias.id) ?? []
      refs.push({ rule, alias })
      table.set(alias.id, refs)
    }
  return table
}

/** The alias table of one vendor (built once per catalog). */
export const aliasTable = (catalog: Catalog, vendor: Vendor): AliasTable => {
  let byVendor = tables.get(catalog)
  if (byVendor === undefined) {
    byVendor = new Map()
    tables.set(catalog, byVendor)
  }
  let table = byVendor.get(vendor)
  if (table === undefined) {
    table = buildTable(catalog, vendor)
    byVendor.set(vendor, table)
  }
  return table
}

const vendorResolution = (id: string, vendor: Vendor, refs: readonly AliasRef[]): Resolution => ({
  id,
  vendor,
  targets: refs.map(({ rule, alias }) => ({ rule, alias })),
  note: null,
})

/** The note for a canonical id that is also a composite vendor id (`path-params`, `operation-tag-defined`). */
const collisionNote = (catalog: Catalog, rule: CatalogRule): string | null => {
  for (const vendor of VENDORS) {
    const refs = aliasTable(catalog, vendor).get(rule.id) ?? []
    const others = refs.filter((ref) => ref.alias.composite && ref.rule !== rule).map((ref) => ref.rule.id)
    if (others.length > 0)
      return `"${rule.id}" is the canonical rule here; ${vendor}'s "${rule.id}" also covers ${others.join(", ")}`
  }
  return null
}

const targetKey = (refs: readonly AliasRef[]): string => [...new Set(refs.map((ref) => ref.rule.id))].sort().join()

/** Native resolution of a vendor id: unambiguous when every vendor that has it means the same rules. */
const nativeVendorResolution = (catalog: Catalog, id: string): Resolution | undefined => {
  const found = VENDORS.flatMap((vendor) => {
    const refs = aliasTable(catalog, vendor).get(id)
    return refs === undefined ? [] : [{ vendor, refs }]
  })
  const [first] = found
  if (first === undefined) return undefined
  if (new Set(found.map(({ refs }) => targetKey(refs))).size > 1) {
    const candidates = found.map(({ vendor, refs }) => `${vendor}: ${targetKey(refs).replaceAll(",", ", ")}`)
    throw new AspecLintError(
      "ruleset-invalid",
      `Rule "${id}" is ambiguous (${candidates.join("; ")}): write the canonical id of the rule you mean`,
    )
  }
  return vendorResolution(id, first.vendor, first.refs)
}

/**
 * The catalog rules an id written in a configuration of `dialect` selects; undefined when no table has it (a custom
 * rule's name). A `native` id that vendors use for different rules throws `AspecLintError("ruleset-invalid")` listing
 * the candidates.
 */
export const resolveRuleId = (catalog: Catalog, dialect: Dialect, id: string): Resolution | undefined => {
  if (dialect === "native") {
    const rule = catalog.rules.get(id)
    if (rule !== undefined)
      return { id, vendor: null, targets: [{ rule, alias: null }], note: collisionNote(catalog, rule) }
    return nativeVendorResolution(catalog, id)
  }
  for (const vendor of DIALECT_VENDORS[dialect]) {
    const refs = aliasTable(catalog, vendor).get(id)
    if (refs !== undefined) return vendorResolution(id, vendor, refs)
  }
  return undefined
}

const FILE_DIALECTS: readonly (readonly [RegExp, Dialect])[] = [
  [/^\.spectral\.(?:ya?ml|json|[cm]?[jt]s)$/, "spectral"],
  [/^\.?redocly\.ya?ml$|^\.redocly\.lint-ignore\.yaml$/, "redocly"],
  [/^buf(?:\.work)?\.ya?ml$/, "buf"],
  [/^(?:aspec-lint|fast-lint)\.ya?ml$/, "native"],
]

/**
 * The dialect of a configuration file by its name; undefined for files without discovery (vacuum rulesets and
 * api-linter configurations are named in `aspec-lint.yaml` `import:` with their dialect, D-58).
 */
export const dialectOfFile = (file: string): Dialect | undefined => {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1)
  return FILE_DIALECTS.find(([pattern]) => pattern.test(name))?.[1]
}
