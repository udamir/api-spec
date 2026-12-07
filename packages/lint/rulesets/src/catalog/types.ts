// Types of the unified rule catalog (design 14 §14.2, DECISIONS D-52 to D-54): catalog rules with their vendor
// aliases, cells and their settings, profiles and compat modes. Types only.

import type { Rule, Ruleset, SeverityOrOff } from "@api-spec/lint-core"

/** A tool whose rule ids are aliases of catalog rules. */
export type Vendor =
  | "spectral"
  | "redocly"
  | "asyncapi-parser"
  | "vacuum"
  | "spectral-owasp"
  | "buf"
  | "api-linter"
  | "graphql-eslint"

/** The format families of catalog rules (`aas`: AsyncAPI; `graphapi`: GraphQL schemas; `any`: every API family). */
export type Family = "oas" | "aas" | "arazzo" | "proto" | "graphapi" | "any"

/** A format version a cell applies to: Redocly's version sections, plus protobuf. */
export type Version = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3" | "arazzo1" | "proto" | "graphapi"

/**
 * How results are presented and which implementation runs (design 14 §14.3; no vacuum profile, D-54; graphql-eslint's
 * messages for its schema rules, design 16 §16.6.7).
 */
export type Profile = "spectral" | "redocly" | "native" | "graphql-eslint"

/** `--compat`: `auto` keeps each cell's profile; the others override it where the rule has that implementation. */
export type CompatMode = "auto" | "spectral" | "redocly" | "vacuum" | "native"

/** The kind of configuration a rule id is written in, which decides the alias tables it resolves through. */
export type Dialect = "spectral" | "redocly" | "vacuum" | "buf" | "api-linter" | "graphql-eslint" | "native"

/** `core`: in the 1.0 catalog; `candidate`: a vacuum-only check after 1.0; `pack`: a rule of a pack (`security`, `aip`). */
export type RuleStatus = "core" | "candidate" | "pack"

export type SeverityName = "error" | "warn" | "info" | "hint"

/** A severity in a vendor preset. */
export type PresetSeverity = SeverityName | "off"

/** Redocly's presets, in the order of a `RedoclyPresetRow`. */
export type RedoclyPreset = "minimal" | "recommended" | "recommended-strict" | "all" | "spec"

/** Severities of a Redocly rule in one version section: `minimal`, `recommended`, `recommended-strict`, `all`, `spec` (null: not in the preset). */
export type RedoclyPresetRow = readonly [
  PresetSeverity | null,
  PresetSeverity | null,
  PresetSeverity | null,
  PresetSeverity | null,
  PresetSeverity | null,
]

/** A graphql-eslint preset's setting of a rule: its severity and options (null: none). */
export interface GraphqlPresetSetting {
  readonly severity: PresetSeverity
  readonly options: Readonly<Record<string, unknown>> | null
}

/** A vendor's rule id for (part of) a catalog rule. */
export interface CatalogAlias {
  readonly vendor: Vendor
  readonly id: string
  /** The versions the alias covers. */
  readonly versions: readonly Version[]
  /** The facets of the rule the alias covers; null: every facet. */
  readonly facets: readonly string[] | null
  /** The vendor id covers several catalog rules. */
  readonly composite: boolean
  /** Match class against the catalog rule (`reference`, `same`, `partial`, `new`, ...; design 14 §14.2). */
  readonly match: string
  /** Spectral's default severity and `recommended` (Spectral aliases; parser-js aliases, whose rules are Spectral rules). */
  readonly spectral?: { readonly severity: SeverityName; readonly recommended: boolean }
  /** Redocly's preset severities per version section (Redocly aliases). */
  readonly redocly?: Readonly<Partial<Record<Version, RedoclyPresetRow>>>
  /** The options a Redocly preset sets besides the severity, by preset (`all`: `allowedValues` of the mime-type rules). */
  readonly redoclyOptions?: Readonly<Partial<Record<RedoclyPreset, Readonly<Record<string, unknown>>>>>
  /** vacuum's severity, `recommended` and the presets that contain the rule (`oas#recommended`, `owasp`, ...). */
  readonly vacuum?: {
    readonly severity: SeverityName
    readonly recommended: boolean
    readonly presets: readonly string[]
  }
  /**
   * graphql-eslint's settings of the rule in its schema presets (`schema-recommended`, `schema-all`, `schema-relay`), as
   * the plugin writes them: a severity, or `[severity, options]`.
   */
  readonly graphqlEslint?: { readonly presets: Readonly<Partial<Record<string, GraphqlPresetSetting>>> }
}

/**
 * A slice of a rule that only one vendor checks (Redocly lints OpenAPI 3.0 `x-webhooks` as webhooks). Its cells are
 * selectable through that vendor's ids and presets, under that vendor's profile, and never by native configuration
 * or `fast-lint:*` presets: native rules carry no vendor-specific behaviour (owner decision 2026-12-04).
 */
export interface VendorFacet {
  readonly name: string
  readonly vendor: Vendor
  readonly versions: readonly Version[]
  readonly summary: string
}

/** The native rule's choice of chapter 15: whose behaviour it takes, its severity, whether `aspec:recommended` has it. */
export interface NativeChoice {
  readonly behaviour: string
  readonly severity: SeverityName
  readonly recommended: boolean
}

/** Implementations a rule has or needs: the Spectral one, and the state of the native one. */
export interface Implementations {
  readonly spectral: boolean
  readonly native: "none" | "write" | "poc" | "after-1.0" | "existing"
}

/** One check (design 14 §14.2). */
export interface CatalogRule {
  /** Canonical, permanent id (D-53). */
  readonly id: string
  readonly families: readonly Family[]
  /** Every version the rule applies to. */
  readonly versions: readonly Version[]
  readonly category: string
  readonly summary: string
  readonly status: RuleStatus
  /** The pack of a `pack` rule (`security`, `aip`). */
  readonly pack: string | null
  readonly aliases: readonly CatalogAlias[]
  /** Facet values vendors configure separately; empty: the rule has no facets. */
  readonly facets: readonly string[]
  readonly vendorFacets: readonly VendorFacet[]
  readonly native: NativeChoice | null
  readonly implementations: Implementations
  /** Options and vendor pins as the design writes them (prose until the native ports give them schemas, C4). */
  readonly options: string | null
  readonly pins: string | null
  readonly categories: readonly string[]
  readonly note: string | null
}

/** A vendor rule that is not a catalog rule, with the reason. */
export interface NotRule {
  readonly vendor: Vendor
  readonly id: string
  readonly reason: string
}

/** The catalog: rules by canonical id (in catalog order), and the vendor rules placed elsewhere. */
export interface Catalog {
  readonly rules: ReadonlyMap<string, CatalogRule>
  readonly notRules: readonly NotRule[]
  /** Redocly rules of formats fast-lint does not lint (Overlay, OpenRPC, GraphQL). */
  readonly outOfScope: readonly NotRule[]
}

/** A cell: the unit a setting applies to (rule, version, facet; null: the rule has no facets). */
export interface Cell {
  readonly rule: string
  readonly version: Version
  readonly facet: string | null
}

/** Where a setting comes from: a preset or a configuration file, and the vendor id it was written as. */
export interface Origin {
  /** `aspec` for native configuration and `aspec:*` presets. */
  readonly vendor: Vendor | "aspec"
  /** The preset name or configuration file. */
  readonly layer: string
  /** The vendor id the setting was written as; null: the canonical id. */
  readonly alias: string | null
}

/** The setting of one cell (design 14 §14.2): the winner brings all of it (no blending of fields, §14.5). */
export interface Setting {
  readonly enabled: boolean
  readonly severity: SeverityOrOff
  readonly options: Readonly<Record<string, unknown>>
  readonly profile: Profile
  /** The result code: the id the configuration used (D-53). */
  readonly displayId: string
  /** `explicit`: named in a file's rules; `preset`: from an `extends` (the merge ranks explicit above preset, D-55). */
  readonly strength: "explicit" | "preset"
  readonly origin: Origin
}

export interface CellSetting {
  readonly cell: Cell
  readonly setting: Setting
}

/** What an implementation is asked for: one catalog rule under one setting, over some versions and facets. */
export interface ImplementationRequest {
  readonly rule: CatalogRule
  readonly setting: Setting
  readonly versions: readonly Version[]
  /** The facets the cells name; null: the rule has no facets. */
  readonly facets: readonly (string | null)[]
}

/** An IR rule that implements a request for some of its versions. */
export interface ImplementedRule {
  readonly rule: Rule
  readonly versions: readonly Version[]
  /**
   * The vendor rule the IR rule is, when it is one (a Spectral rule: its Spectral alias). Several vendor rules can
   * implement one cell (Spectral's composite rules); a setting written in that vendor's ids names each by its own id.
   */
  readonly alias?: CatalogAlias
  /**
   * The Spectral rules (by Spectral id) a native port replaces (stage T3): where a provider gives one of them for the
   * request, the port takes its place, texts, formats and versions (`compile.ts`); elsewhere it is its own rule.
   */
  readonly replaces?: readonly string[]
}

/** Gives the IR rules that implement a request (none: no implementation for that profile yet). */
export type ImplementationProvider = (request: ImplementationRequest) => readonly ImplementedRule[]

/** A group of cells no implementation covers (native ports come with C4, C9, C11, C12). */
export interface MissingImplementation {
  readonly rule: string
  readonly profile: Profile
  readonly displayId: string
  readonly versions: readonly Version[]
}

/** A compiled catalog selection: the IR ruleset, what has no implementation yet, and notes for the user. */
export interface CompiledCatalog {
  readonly ruleset: Ruleset
  readonly missing: readonly MissingImplementation[]
  readonly notes: readonly string[]
}
