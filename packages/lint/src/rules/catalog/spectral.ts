// The Spectral implementations of catalog rules: today's IR rules of the Spectral rulesets, found by their Spectral
// alias. They serve the `spectral` profile, and the `native` profile of rules that have no native implementation
// planned (Spectral-only rules, design 14 §14.3: "for Spectral-only rules the Spectral implementation in 1.0"), and
// the native variants that are Spectral's check (`document-schema`'s official JSON Schemas, owner decision 2026-12-04).

import type { Ruleset } from "../../core/index.ts"
import { nativeWorded } from "./native-wording.ts"
import type { CatalogAlias, ImplementationProvider, ImplementationRequest, ImplementedRule } from "./types.ts"

/**
 * A variant of a native rule the Spectral implementation serves: the option that selects it, the value that does, and
 * the value a vendor's pins give the option under the native profile (the native implementation serves the others).
 */
export interface SpectralVariant {
  readonly option: string
  readonly value: unknown
  readonly pins: Readonly<Record<string, unknown>>
}

/** The native variants that are Spectral's check, by canonical id. */
export const SPECTRAL_VARIANTS: Readonly<Record<string, SpectralVariant>> = {
  // the official JSON Schemas (`validator: json-schema`, the native default); the type tree is native
  "document-schema": { option: "validator", value: "json-schema", pins: { redocly: "type-tree" } },
}

/** True when the native setting selects the rule's variant that Spectral's implementation is. */
const servesVariant = ({ rule, setting }: ImplementationRequest): boolean => {
  const variant = Object.hasOwn(SPECTRAL_VARIANTS, rule.id) ? SPECTRAL_VARIANTS[rule.id] : undefined
  if (variant === undefined) return false
  const { options, origin } = setting
  const pinned = Object.hasOwn(variant.pins, origin.vendor) ? variant.pins[origin.vendor] : variant.value
  return (Object.hasOwn(options, variant.option) ? options[variant.option] : pinned) === variant.value
}

const serves = (request: ImplementationRequest): boolean => {
  const { rule, setting } = request
  if (setting.profile !== "native") return setting.profile === "spectral"
  return rule.implementations.native === "none" || servesVariant(request)
}

const facetsMatch = ({ facets: own }: CatalogAlias, facets: readonly (string | null)[]): boolean =>
  own === null || facets.some((facet) => facet === null || own.includes(facet))

/**
 * A provider over the Spectral rulesets (by `extends` name: `spectral:oas`, `spectral:asyncapi`, later
 * `spectral:arazzo`): each Spectral alias of the rule whose versions and facets meet the request gives its rule for
 * the versions they share. Under the native profile the rule has fast-lint's wording (`native-wording.ts`, D-75).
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
      if (rule === undefined || versions.length === 0) return []
      return [{ rule: request.setting.profile === "native" ? nativeWorded(rule, alias.id) : rule, versions, alias }]
    })
  }
