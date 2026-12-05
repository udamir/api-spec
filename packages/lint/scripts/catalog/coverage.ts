// The catalog's coverage check (design 14 §14.7 "Alias table integrity"; the check of the design's catalog/tools/gen.mjs,
// repeated on the repository's copy): every pinned vendor rule is placed in the catalog or listed as not a rule; no
// alias names an unknown vendor rule; a vendor id on several rules is composite, faceted or scoped to other versions;
// fast-lint's own Spectral and buf rules all have their alias; no canonical id is a composite vendor id beyond the two
// listed collisions; and, when the design repository is next to this one, the data equals a fresh generation.

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { BUF_LINT_RULES } from "../../functions/src/index.ts"
import {
  aliasTable,
  ASYNCAPI_DEFINITION,
  catalogOf,
  OAS_DEFINITION,
  parseCatalogPart,
  protoapiRuleset,
  resolveRuleId,
  VENDORS,
  type Catalog,
  type Vendor,
} from "../../rulesets/src/index.ts"
import { DATA_DIR, DEFAULT_DESIGN, generate, serialize, VENDOR_FILE } from "./generate.ts"
import { PRESETS_FILE } from "./spectral-presets.ts"
import { ROUTES_FILE } from "./spectral-routes.ts"
import { VENDOR_FACETS } from "./vendor-facets.ts"

/** Canonical ids that are also a composite vendor id, kept because another name would rename a well-known check (§14.2). */
const COLLISIONS = new Set(["path-params", "operation-tag-defined"])

/** Engine diagnostics Spectral reports under a rule-like code (not in its rulesets). */
const SPECTRAL_DIAGNOSTICS = new Set(["invalid-ref"])

interface VendorRules {
  readonly vendors: Record<string, unknown>
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"))

export const repositoryCatalog = (): Catalog =>
  catalogOf(["api", "proto", "graphql"].map((part) => parseCatalogPart(readJson(join(DATA_DIR, `${part}.json`)), part)))

const vendorIds = (rules: VendorRules, vendor: Vendor): string[] => {
  const value = rules.vendors[vendor]
  if (Array.isArray(value)) return value.map(String)
  const inScope = (value as { inScope?: unknown[] } | undefined)?.inScope
  return (inScope ?? []).map(String)
}

const placementProblems = (catalog: Catalog, rules: VendorRules): string[] => {
  const problems: string[] = []
  const notRules = new Set(catalog.notRules.map((entry) => `${entry.vendor}:${entry.id}`))
  for (const vendor of VENDORS) {
    const known = new Set(vendorIds(rules, vendor))
    const table = aliasTable(catalog, vendor)
    for (const id of known)
      if (!table.has(id) && !notRules.has(`${vendor}:${id}`)) problems.push(`unplaced ${vendor}:${id}`)
    for (const id of table.keys())
      if (!known.has(id) && !(vendor === "spectral" && SPECTRAL_DIAGNOSTICS.has(id)))
        problems.push(`unknown ${vendor}:${id}`)
    for (const [id, refs] of table) {
      const disjoint = refs.every((ref, i) =>
        refs.every((other, j) => i === j || !ref.alias.versions.some((v) => other.alias.versions.includes(v))),
      )
      if (refs.length > 1 && !disjoint && !refs.every((ref) => ref.alias.composite || ref.alias.facets !== null))
        problems.push(
          `placed twice without composite, facets or versions: ${vendor}:${id} → ${refs.map((ref) => ref.rule.id).join(", ")}`,
        )
    }
  }
  const outOfScope = new Set(catalog.outOfScope.map((entry) => `${entry.id}@${entry.reason}`))
  const redocly = (rules.vendors["redocly"] as { outOfScope?: unknown[] } | undefined)?.outOfScope ?? []
  for (const entry of redocly.map(String))
    if (!outOfScope.has(entry)) problems.push(`out-of-scope Redocly rule not listed: ${entry}`)
  return problems
}

/** fast-lint's own rules: every Spectral rule of the built-in rulesets and every buf rule has its alias. */
const repositoryProblems = (catalog: Catalog): string[] => {
  const problems: string[] = []
  const spectral = aliasTable(catalog, "spectral")
  for (const name of [...Object.keys(OAS_DEFINITION.rules), ...Object.keys(ASYNCAPI_DEFINITION.rules)])
    if (!spectral.get(name)?.some((ref) => ref.alias.spectral !== undefined))
      problems.push(`spectral rule without a catalog alias: ${name}`)
  const buf = aliasTable(catalog, "buf")
  for (const id of Object.keys(BUF_LINT_RULES))
    if (!buf.has(id)) problems.push(`buf rule without a catalog alias: ${id}`)
  for (const name of Object.keys(protoapiRuleset.rules))
    if (!catalog.rules.has(name)) problems.push(`protoapi rule not in the catalog: ${name}`)
  return problems
}

/** Every vendor-only facet is on a rule the vendor has an alias of, for the facet's versions. */
const vendorFacetProblems = (catalog: Catalog): string[] =>
  VENDOR_FACETS.flatMap((facet) =>
    facet.rules.flatMap((id) => {
      const aliases = catalog.rules.get(id)?.aliases.filter((alias) => alias.vendor === facet.vendor) ?? []
      const covered = facet.versions.every((version) => aliases.some((alias) => alias.versions.includes(version)))
      return covered ? [] : [`vendor facet ${facet.name} on ${id} without a ${facet.vendor} alias of its versions`]
    }),
  )

const namingProblems = (catalog: Catalog): string[] =>
  [...catalog.rules.keys()].flatMap((id) => {
    if (COLLISIONS.has(id)) return []
    const composite = VENDORS.filter((vendor) =>
      aliasTable(catalog, vendor)
        .get(id)
        ?.some((ref) => ref.alias.composite),
    )
    return composite.length === 0 ? [] : [`canonical id is a composite ${composite.join(", ")} id: ${id}`]
  })

/** Vendor ids `fast-lint.yaml` cannot use without the canonical id (an error that lists the candidates). */
export const ambiguousIds = (catalog: Catalog): string[] => {
  const ids = new Set(VENDORS.flatMap((vendor) => [...aliasTable(catalog, vendor).keys()]))
  return [...ids].filter((id) => {
    try {
      resolveRuleId(catalog, "native", id)
      return false
    } catch {
      return true
    }
  })
}

const freshnessProblems = (design: string): string[] => {
  const { api, proto, graphql, presets, routes, vendors } = generate(design)
  const files: [string, unknown][] = [
    [join(DATA_DIR, "api.json"), api],
    [join(DATA_DIR, "proto.json"), proto],
    [join(DATA_DIR, "graphql.json"), graphql],
    [join(DATA_DIR, PRESETS_FILE), presets],
    [join(DATA_DIR, ROUTES_FILE), routes],
    [VENDOR_FILE, vendors],
  ]
  return files.flatMap(([file, value]) =>
    readFileSync(file, "utf8") === serialize(value) ? [] : [`out of date (run scripts/catalog/generate.ts): ${file}`],
  )
}

export interface CoverageReport {
  readonly problems: readonly string[]
  readonly rules: number
  readonly aliases: Readonly<Record<string, number>>
  readonly ambiguous: readonly string[]
  /** False when the design repository is not next to this one (the freshness check is skipped). */
  readonly freshness: boolean
}

/** Runs every check; `design` is the design repository (skipped when absent). */
export const checkCatalog = async (design = DEFAULT_DESIGN): Promise<CoverageReport> => {
  const catalog = repositoryCatalog()
  const rules = readJson(VENDOR_FILE) as VendorRules
  const freshness = existsSync(join(design, "catalog/unified-rules.yaml"))
  const problems = [
    ...placementProblems(catalog, rules),
    ...repositoryProblems(catalog),
    ...namingProblems(catalog),
    ...vendorFacetProblems(catalog),
    ...(freshness ? freshnessProblems(design) : []),
  ]
  const aliases = Object.fromEntries(
    VENDORS.map((vendor) => [
      vendor,
      [...aliasTable(catalog, vendor).values()].reduce((n, refs) => n + refs.length, 0),
    ]),
  )
  return { problems, rules: catalog.rules.size, aliases, ambiguous: ambiguousIds(catalog), freshness }
}
