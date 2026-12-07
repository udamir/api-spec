// The contract between the native rule ports of the unified catalog (design 14 §14.2–14.3, chapter 13 F3) and the
// catalog's native provider (`@api-spec/lint-rulesets`): a catalog rule's native implementation builds the IR rule for one
// request (a profile, the setting's options, the facets of its cells and the id it was written as); the catalog
// compiler then sets the IR rule's name, code, canonical id, severity, formats and locations. Shared by every group
// (`meta`, `api`, `schema`, `asyncapi`). Types and the vendor-facet test only.

import type { FormatFamily, NativeRule } from "@api-spec/lint-core"
import type { ArazzoDocumentSchemas } from "../arazzo/document-schema.ts"
import type { AsyncApiSpecs } from "../asyncapi/specs.ts"

/**
 * The profiles a native implementation serves: Redocly's behaviour and presentation, or fast-lint's. A request with
 * the catalog's `spectral` profile (vacuum's settings) is served as `native`.
 */
export type NativeProfile = "native" | "redocly" | "graphql-eslint"

/** What a native implementation is asked for: one catalog rule under one setting. */
export interface NativeRuleRequest {
  /** `redocly`: Redocly's behaviour, messages and locations; anything else: fast-lint's. */
  readonly profile: NativeProfile | "spectral"
  /** The setting's options as the configuration wrote them (a vendor's pins already merged under them). */
  readonly options: Readonly<Record<string, unknown>>
  /**
   * The facets the cells name; `null` for a rule without facets. Vendor facets (`x-webhooks`, D-64) are named only
   * under their vendor's profile, as `x-webhooks` or, for a rule whose vendor aliases name facets, `x-webhooks:<facet>`
   * per facet of the alias (so each alias has its own vendor cells and display id).
   */
  readonly facets: readonly (string | null)[]
  /**
   * The vendor id the setting was written as (null or absent: the canonical id). Under the `redocly` profile it names
   * the Redocly rule to reproduce where one catalog rule has several Redocly aliases (`server-variables`).
   */
  readonly alias?: string | null
  /**
   * The document schemas the host loads on first use (`@api-spec/lint-rulesets`' loaders): the ports of Spectral's
   * document-schema checks (stage T3) need them. Absent: those ports report that they cannot run.
   */
  readonly schemas?: NativeSchemas
}

/** The document schemas a host gives the native rules, each loaded on its first call. */
export interface NativeSchemas {
  /** `@asyncapi/specs`' `schemas` (the version Spectral 6.17.1 uses). */
  asyncApi(): Promise<AsyncApiSpecs>
  /** The Arazzo 1.0 schema and the schemas it references (spectral-rulesets 1.23.1's). */
  arazzo(): Promise<ArazzoDocumentSchemas>
}

/** A native port of one catalog rule. */
export interface NativeRuleImplementation {
  readonly profiles: readonly NativeProfile[]
  /** The format families the rule has checks for (absent: those of the IR rule `create` gives). */
  readonly families?: readonly FormatFamily[]
  /** The native defaults of the rule's options (chapter 15). */
  readonly defaults: Readonly<Record<string, unknown>>
  /**
   * The options a vendor's alias fixes when it runs this implementation under the native profile (chapter 15
   * "pins"), by vendor (`spectral`, `redocly`, `vacuum`); the configured options win over them.
   */
  readonly pins: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /**
   * The Spectral rules (by Spectral id) this implementation replaces under the native profile (stage T3): the catalog
   * compiles it in their place, with their texts, formats and locations, for their versions.
   */
  readonly replaces?: readonly string[]
  /** Builds the IR rule; throws `AspecLintError("ruleset-invalid")` for invalid options. */
  create(request: NativeRuleRequest): NativeRule
}

/**
 * True when the request selects the vendor facet (`x-webhooks`): its cells are named, as such or per facet of the
 * alias (`x-webhooks:<facet>`). Never implied by a rule without facets (`null`).
 */
export const hasVendorFacet = (request: NativeRuleRequest, facet: string): boolean =>
  request.facets.some((item) => item === facet || (item !== null && item.startsWith(`${facet}:`)))
