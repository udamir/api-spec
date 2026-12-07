// The `spectral:*` built-in rulesets as presets over the unified catalog (design 14 §14.4, stage C1): Spectral's own
// selection (`presetSettings`) compiled through the catalog onto the Spectral implementations. The catalog generator
// compiles them in advance (`data/spectral-presets.json`: each IR rule's implementation, result code, canonical id,
// severity and enabled flag), so startup only links those rows onto the implementations; a compat mode compiles them
// at run time from the API catalog.

import { AspecLintError, setOwn, type Rule, type SeverityOrOff } from "../../core/index.ts"
import { applyCompat, type Implemented } from "../catalog/compat.ts"
import { compileCatalog } from "../catalog/compile.ts"
import { presetSettings } from "../catalog/presets.ts"
import { boolean, fail, fields, list, string, type Reader } from "../catalog/read.ts"
import { spectralImplementation } from "../catalog/spectral.ts"
import type { Catalog, CompatMode, CompiledCatalog, ImplementationProvider } from "../catalog/types.ts"
import type { SpectralPresetName } from "./implementations.ts"
import type { BuiltinRuleset } from "./types.ts"

export interface SpectralPresetOptions {
  /** The catalog to compile from (`loadCatalog(["api"])`). */
  readonly catalog: Catalog
  /** Applied to the preset's settings (design 14 §14.3); a cell whose new setting has no implementation keeps its own. */
  readonly compat?: CompatMode
  /** Tried before the Spectral implementation (native ports). */
  readonly implementations?: readonly ImplementationProvider[]
}

const implementedBy =
  (providers: readonly ImplementationProvider[]): Implemented =>
  (request) =>
    providers.some((provider) => provider(request).length > 0)

/** The rules in Spectral's rule order (a part a compat mode split off, `name#2`, after its rule; others last). */
const inOrderOf = (base: BuiltinRuleset, rules: Readonly<Record<string, Rule>>): Record<string, Rule> => {
  const order = new Map(Object.keys(base.rules).map((name, index) => [name, index]))
  const placed = Object.entries(rules).map(
    ([name, rule]) => [order.get(name) ?? order.get(name.replace(/#\d+$/, "")) ?? order.size, name, rule] as const,
  )
  const ordered: Record<string, Rule> = {}
  for (const [, name, rule] of placed.sort(([a], [b]) => a - b)) setOwn(ordered, name, rule)
  return ordered
}

const missingNotes = ({ missing }: CompiledCatalog): string[] =>
  missing.map(
    ({ rule, profile, displayId, versions }) =>
      `"${displayId}" (${rule}) has no ${profile} implementation for ${versions.join(", ")} and is left out`,
  )

/**
 * The preset `name` (Spectral's `recommended` mode; a ruleset's `extends` mode applies on top, as for any ruleset)
 * compiled over `base`, its Spectral implementation: the same rules, given targets, `then` clauses, severities,
 * formats and documentation URLs, with each rule's result code and canonical catalog id. Notes list the rules a compat
 * mode could not change and the cells without an implementation.
 */
export const compileSpectralPreset = (
  name: SpectralPresetName,
  base: BuiltinRuleset,
  options: SpectralPresetOptions,
): BuiltinRuleset => {
  const { catalog, compat } = options
  const providers = [...(options.implementations ?? []), spectralImplementation({ [name]: base })]
  const preset = presetSettings(catalog, name)
  const applied =
    compat === undefined
      ? { settings: preset, notes: [] }
      : applyCompat(catalog, preset, compat, implementedBy(providers))
  const compiled = compileCatalog({ catalog, settings: applied.settings, implementations: providers })
  const notes = [...applied.notes, ...compiled.notes, ...missingNotes(compiled)]
  return { ...base, rules: inOrderOf(base, compiled.ruleset.rules), ...(notes.length > 0 ? { notes } : {}) }
}

/** One IR rule of a compiled preset whose implementation is the rule of the same name, formats unchanged. */
export interface PresetRow {
  readonly name: string
  readonly code: string
  readonly canonical: string
  readonly severity: SeverityOrOff
  readonly enabled: boolean
}

/** The compiled presets as the catalog generator writes them (`data/spectral-presets.json`). */
export interface SpectralPresetsData {
  readonly presets: Readonly<Record<SpectralPresetName, readonly PresetRow[]>>
}

const SEVERITIES: readonly SeverityOrOff[] = [-1, 0, 1, 2, 3]

const severityOrOff: Reader<SeverityOrOff> = (value, path) => {
  const found = SEVERITIES.find((item) => item === value)
  if (found === undefined) throw fail(path, "a severity")
  return found
}

const row: Reader<PresetRow> = (value, path) => {
  const f = fields(value, path)
  return {
    name: f.get("name", string),
    code: f.get("code", string),
    canonical: f.get("canonical", string),
    severity: f.get("severity", severityOrOff),
    enabled: f.get("enabled", boolean),
  }
}

/** Reads `data/spectral-presets.json` (generated; a failure throws `AspecLintError("internal")` naming the path). */
export const readPresetsData = (value: unknown): SpectralPresetsData => {
  const presets = fields(
    fields(value, "").get("presets", (item) => item),
    "/presets",
  )
  const rows = list(row)
  return {
    presets: {
      "spectral:oas": presets.get("spectral:oas", rows),
      "spectral:asyncapi": presets.get("spectral:asyncapi", rows),
      "spectral:arazzo": presets.get("spectral:arazzo", rows),
    },
  }
}

/** A compiled preset from its rows: each row's implementation with the row's ids, severity and enabled flag. */
export const linkSpectralPreset = (base: BuiltinRuleset, rows: readonly PresetRow[]): BuiltinRuleset => {
  const rules: Record<string, Rule> = {}
  for (const { name, code, canonical, severity, enabled } of rows) {
    const rule = Object.hasOwn(base.rules, name) ? base.rules[name] : undefined
    if (rule === undefined)
      throw new AspecLintError("internal", `${base.name} has no rule ${name} (run scripts/catalog/generate.ts)`)
    setOwn(rules, name, { ...rule, code, canonical, severity, enabled })
  }
  return { ...base, rules }
}
