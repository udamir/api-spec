// The Spectral implementations of catalog rules: today's IR rules of the Spectral rulesets, found by their Spectral
// alias. They serve the `spectral` profile, and the `native` profile of rules that have no native implementation
// planned (Spectral-only rules, design 14 §14.3: "for Spectral-only rules the Spectral implementation in 1.0").

import type { Ruleset } from "@fast-lint/core"
import type { CatalogAlias, ImplementationProvider, ImplementationRequest, ImplementedRule } from "./types.ts"

const serves = ({ rule, setting }: ImplementationRequest): boolean =>
  setting.profile === "spectral" || (setting.profile === "native" && rule.implementations.native === "none")

const facetsMatch = ({ facets: own }: CatalogAlias, facets: readonly (string | null)[]): boolean =>
  own === null || facets.some((facet) => facet === null || own.includes(facet))

/**
 * A provider over the Spectral rulesets (by `extends` name: `spectral:oas`, `spectral:asyncapi`, later
 * `spectral:arazzo`): each Spectral alias of the rule whose versions and facets meet the request gives its rule for
 * the versions they share.
 */
export const spectralImplementation =
  (rulesets: Readonly<Record<string, Ruleset>>): ImplementationProvider =>
  (request) => {
    if (!serves(request)) return []
    const sets = Object.values(rulesets)
    return request.rule.aliases.flatMap((alias): ImplementedRule[] => {
      if (alias.vendor !== "spectral" || !facetsMatch(alias, request.facets)) return []
      const versions = alias.versions.filter((version) => request.versions.includes(version))
      const rule = sets.find((set) => Object.hasOwn(set.rules, alias.id))?.rules[alias.id]
      return rule === undefined || versions.length === 0 ? [] : [{ rule, versions, alias }]
    })
  }
