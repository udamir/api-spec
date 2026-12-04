// `@fast-lint/functions/native`: the native ports of the unified catalog's rules (roadmap C4), by canonical id. A
// separate entry, loaded only when a configuration selects a Redocly- or native-profile cell (the catalog's native
// provider in `@fast-lint/rulesets` imports it on first use), so Spectral rulesets never load it.

import { API_RULES } from "./api/registry.ts"
import { arazzoRules } from "./arazzo/registry.ts"
import { asyncApiRules } from "./asyncapi/registry.ts"
import { metaRules } from "./meta/registry.ts"
import { schemaRules } from "./schema/registry.ts"
import { securityRules } from "./security/registry.ts"
import type { NativeRuleImplementation } from "./types.ts"

type Registry = Readonly<Record<string, NativeRuleImplementation>>

/**
 * The registries of each group: info, docs, tags, servers and security; API structure; schemas and examples; AsyncAPI;
 * the security pack; Arazzo.
 */
export const NATIVE_GROUPS: Readonly<Record<"meta" | "api" | "schema" | "asyncapi" | "security" | "arazzo", Registry>> =
  {
    meta: metaRules,
    api: API_RULES,
    schema: schemaRules,
    asyncapi: asyncApiRules,
    security: securityRules,
    arazzo: arazzoRules,
  }

const merged = (): Readonly<Record<string, readonly NativeRuleImplementation[]>> => {
  const rules = new Map<string, NativeRuleImplementation[]>()
  for (const registry of Object.values(NATIVE_GROUPS))
    for (const [id, implementation] of Object.entries(registry))
      rules.set(id, [...(rules.get(id) ?? []), implementation])
  return Object.fromEntries(rules)
}

/**
 * Every native implementation by canonical id: one per group that has checks for the rule, each for its format
 * families (the provider runs each on the versions of its families).
 */
export const nativeRules: Readonly<Record<string, readonly NativeRuleImplementation[]>> = merged()

export { hasVendorFacet } from "./types.ts"
export { messageStyleProblems } from "./messages.ts"
export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
// Redocly's type trees, for the Redocly profile's skipped nodes in `fast-lint` (roadmap C5)
export { treeOf as redoclyTypeTree, versionOf as redoclySpecVersion } from "./schema/document-schema-trees.ts"
export type { NormalizedNodeType as RedoclyNodeType } from "./schema/document-schema-types.ts"
