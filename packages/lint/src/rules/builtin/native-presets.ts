// `aspec:recommended` and `aspec:all` as built-in rulesets (roadmap C10, design 14 §14.4, D-56): the native
// selections of the catalog (`presetSettings`) compiled with the native implementations, and with the Spectral
// implementations for the rules whose native profile is Spectral's check (Spectral-only rules, `document-schema`'s
// official JSON Schemas). Every core rule is compiled, the rules the preset leaves out disabled (as Spectral's `extends`
// keeps the rules a mode leaves out), so a setting naming any catalog rule finds it. Compiled on first use: the catalog
// data and the native rule ports are imported then (`builtins.ts`), never on the path of the `spectral:*` presets.

import { setOwn, type Rule, type Ruleset } from "../../core/index.ts"
import { applyCompat } from "../catalog/compat.ts"
import { compileCatalog } from "../catalog/compile.ts"
import { graphqlPresetOf, presetSettings } from "../catalog/presets.ts"
import { spectralImplementation } from "../catalog/spectral.ts"
import type { Catalog, CompatMode, CompiledCatalog, ImplementationProvider } from "../catalog/types.ts"
import type { BuiltinRuleset } from "./types.ts"

/** The native presets of the catalog that are built-in rulesets. */
export const NATIVE_PRESET_NAMES: readonly string[] = [
  "aspec:recommended",
  "aspec:all",
  "graphql-eslint:schema-recommended",
  "graphql-eslint:schema-all",
  "graphql-eslint:schema-relay",
]

/** The ruleset used without any configuration (D-42 amended by the owner, 2026-12-04). */
export const DEFAULT_PRESET = "aspec:recommended"

/** True for `aspec:recommended`, `aspec:all` and graphql-eslint's schema presets (with their flat-config names). */
export const isNativePresetName = (name: string): boolean =>
  NATIVE_PRESET_NAMES.includes(name) || graphqlPresetOf(name) !== undefined

export interface NativePresetOptions {
  readonly catalog: Catalog
  /** The native implementations (`loadNativeImplementations()`), tried before the Spectral ones. */
  readonly implementations: readonly ImplementationProvider[]
  /** The Spectral rulesets by name (`builtinRulesets`): the implementations of Spectral-only rules. */
  readonly builtins: Readonly<Record<string, Ruleset>>
  /** `--compat` (D-54, D-66): each rule with that vendor's implementation gets its profile and ids. */
  readonly compat?: CompatMode
}

const implementedBy =
  (providers: readonly ImplementationProvider[]) =>
  (request: Parameters<ImplementationProvider>[0]): boolean =>
    providers.some((provider) => provider(request).length > 0)

const missingNotes = ({ missing }: CompiledCatalog): string[] =>
  missing.map(
    ({ rule, profile, displayId, versions }) =>
      `"${displayId}" (${rule}) has no ${profile} implementation for ${versions.join(", ")} and is left out`,
  )

/**
 * A native preset compiled over the catalog: its IR rules named by canonical id (`#2`, … for further IR rules of one
 * rule), coded by the display id, with notes for a compat mode's rules without an implementation.
 */
export const compileNativePreset = (name: string, options: NativePresetOptions): BuiltinRuleset => {
  const { catalog, compat = "auto" } = options
  const providers = [...options.implementations, spectralImplementation(options.builtins)]
  const applied = applyCompat(catalog, presetSettings(catalog, name), compat, implementedBy(providers))
  const compiled = compileCatalog({ catalog, settings: applied.settings, implementations: providers })
  const notes = [...new Set([...applied.notes, ...compiled.notes, ...missingNotes(compiled)])]
  // `recommended` is what an `extends` mode reads: a rule the preset leaves out stays out under `recommended`
  const rules: Record<string, Rule> = {}
  for (const [id, rule] of Object.entries(compiled.ruleset.rules))
    setOwn(rules, id, { ...rule, recommended: rule.enabled !== false })
  return {
    ...compiled.ruleset,
    rules,
    name,
    documentationUrl: null,
    aliases: {},
    ...(notes.length > 0 ? { notes } : {}),
  }
}
