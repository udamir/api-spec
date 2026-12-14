// `src/rules/native`: the native ports of the unified catalog's rules (roadmap C4), by canonical id. A
// separate entry, loaded only when a configuration selects a Redocly- or native-profile cell (the catalog's native
// provider in `src/rules` imports it on first use), so Spectral rulesets never load it.

import { API_RULES } from "./api/registry.ts"
import { arazzoRules } from "./arazzo/registry.ts"
import { asyncApiRules } from "./asyncapi/registry.ts"
import { metaRules } from "./meta/registry.ts"
import { schemaRules } from "./schema/registry.ts"
import { securityRules } from "./security/registry.ts"
import { spectralRules } from "./spectral/registry.ts"
import type { NativeRuleImplementation } from "./types.ts"
import { checkNames, checkTypes } from "./options.ts"
import { restrictToVendorFacet } from "./vendor-facet.ts"

type Registry = Readonly<Record<string, NativeRuleImplementation>>

/**
 * The registries of each group: info, docs, tags, servers and security; API structure; schemas and examples; AsyncAPI;
 * the security pack; Arazzo; the ports of Spectral's and parser-js's rules on the resolved tree.
 */
export const NATIVE_GROUPS: Readonly<
  Record<"meta" | "api" | "schema" | "asyncapi" | "security" | "arazzo" | "spectral", Registry>
> = {
  meta: metaRules,
  api: API_RULES,
  schema: schemaRules,
  asyncapi: asyncApiRules,
  security: securityRules,
  arazzo: arazzoRules,
  spectral: spectralRules,
}

/**
 * An implementation whose options are checked against its declared ones first (options.ts), and whose
 * `x-webhooks`-only requests report below `x-webhooks` only (vendor-facet.ts).
 */
const wrapped = (id: string, implementation: NativeRuleImplementation): NativeRuleImplementation => ({
  ...implementation,
  create: (request) => {
    checkNames(id, implementation, request)
    const rule = implementation.create(request)
    checkTypes(id, implementation, request)
    return restrictToVendorFacet(request, rule)
  },
})

const merged = (): Readonly<Record<string, readonly NativeRuleImplementation[]>> => {
  const rules = new Map<string, NativeRuleImplementation[]>()
  for (const registry of Object.values(NATIVE_GROUPS))
    for (const [id, implementation] of Object.entries(registry))
      rules.set(id, [...(rules.get(id) ?? []), wrapped(id, implementation)])
  return Object.fromEntries(rules)
}

/**
 * Every native implementation by canonical id: one per group that has checks for the rule, each for its format
 * families (the provider runs each on the versions of its families).
 */
export const nativeRules: Readonly<Record<string, readonly NativeRuleImplementation[]>> = merged()

export { hasVendorFacet } from "./types.ts"
export { messageStyleProblems } from "./messages.ts"
export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest, NativeSchemas } from "./types.ts"
// Redocly's type trees and rule visitors, for the Redocly profile's skipped nodes in `src/linter` (roadmap C5, D-108)
export { treeOf as redoclyTypeTree, versionOf as redoclySpecVersion } from "./schema/document-schema-trees.ts"
export type { NormalizedNodeType as RedoclyNodeType } from "./schema/document-schema-types.ts"
export { REDOCLY_VISITORS, type RedoclyFamily } from "./redocly-visitors.ts"
export type { TreeVersion as RedoclySpecVersion } from "./schema/document-schema-trees.ts"
