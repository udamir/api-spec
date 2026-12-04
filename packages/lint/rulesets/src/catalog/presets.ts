// Presets as data over the catalog (design 14 §14.4): each vendor preset is a faithful copy of the vendor's own
// selection, written in its ids and severities (so its settings carry the vendor's profile and display ids, and select
// the vendor's vendor-only cells); `fast-lint:recommended` and `fast-lint:all` are native selections by canonical id.

import { FastLintError } from "@fast-lint/core"
import type { RuleTarget } from "./aliases.ts"
import { targetSetting, targetSettings } from "./cells.ts"
import type { Catalog, CatalogAlias, CatalogRule, CellSetting, PresetSeverity, Version } from "./types.ts"
import { FAMILY_VERSIONS } from "./versions.ts"

/** Spectral's `extends` modes (also vacuum's, whose rulesets are Spectral rulesets). */
export type PresetMode = "recommended" | "all" | "off"

const REDOCLY = ["minimal", "recommended", "recommended-strict", "all", "spec"] as const

/** Every preset name the catalog compiles. */
export const PRESET_NAMES: readonly string[] = [
  "spectral:oas",
  "spectral:asyncapi",
  "spectral:arazzo",
  ...REDOCLY.map((name) => `redocly:${name}`),
  "vacuum:oas",
  "vacuum:asyncapi",
  "vacuum:arazzo",
  "vacuum:owasp",
  "vacuum:all",
  "fast-lint:recommended",
  "fast-lint:all",
]

const SPECTRAL_VERSIONS: Readonly<Record<string, readonly Version[]>> = {
  "spectral:oas": FAMILY_VERSIONS.oas,
  "spectral:asyncapi": FAMILY_VERSIONS.aas,
  "spectral:arazzo": FAMILY_VERSIONS.arazzo,
}

/** Every (rule, alias) of one vendor, in catalog order. */
const vendorTargets = (
  catalog: Catalog,
  vendor: CatalogAlias["vendor"],
): { rule: CatalogRule; alias: CatalogAlias }[] =>
  [...catalog.rules.values()].flatMap((rule) =>
    rule.aliases.filter((alias) => alias.vendor === vendor).map((alias) => ({ rule, alias })),
  )

const enabledIn = (mode: PresetMode, recommended: boolean): boolean =>
  mode === "all" || (mode === "recommended" && recommended)

const settingsOf = (target: RuleTarget, severity: PresetSeverity, layer: string, versions?: readonly Version[]) => {
  const setting = targetSetting(target, { severity, strength: "preset", layer })
  return targetSettings(target, setting, versions)
}

/** With the enabled flag of the mode: Spectral keeps the rules a mode leaves out, disabled. */
const withEnabled = (settings: CellSetting[], enabled: boolean): CellSetting[] =>
  settings.map(({ cell, setting }) => ({ cell, setting: { ...setting, enabled: enabled && setting.enabled } }))

/** The rules of a Spectral ruleset: Spectral aliases with Spectral's defaults (not `invalid-ref`, an engine diagnostic). */
const spectralPreset = (catalog: Catalog, name: string, mode: PresetMode, versions: readonly Version[]) =>
  vendorTargets(catalog, "spectral").flatMap((target) => {
    const defaults = target.alias.spectral
    if (defaults === undefined || !target.alias.versions.some((version) => versions.includes(version))) return []
    const settings = settingsOf(target, defaults.severity, name, versions)
    return withEnabled(settings, enabledIn(mode, defaults.recommended))
  })

const redoclyPreset = (catalog: Catalog, name: string, index: number): CellSetting[] =>
  vendorTargets(catalog, "redocly").flatMap((target) =>
    Object.entries(target.alias.redocly ?? {}).flatMap(([section, row]) => {
      const severity = row[index]
      const version = target.alias.versions.find((item) => item === section)
      return severity == null || version === undefined ? [] : settingsOf(target, severity, name, [version])
    }),
  )

/** vacuum's preset tags: `oas#recommended`, `owasp`, ...; `vacuum:all` has every rule of every preset. */
const vacuumPreset = (catalog: Catalog, name: string, mode: PresetMode): CellSetting[] => {
  const family = name.slice("vacuum:".length)
  const inPreset = (tags: readonly string[]): boolean =>
    family === "all" || tags.some((tag) => tag === family || tag.startsWith(`${family}#`))
  const enabled = (tags: readonly string[]): boolean =>
    family === "all" || family === "owasp" ? mode !== "off" : tags.includes(`${family}#${mode}`)
  return vendorTargets(catalog, "vacuum").flatMap((target) => {
    const vacuum = target.alias.vacuum
    if (vacuum === undefined || !inPreset(vacuum.presets)) return []
    return withEnabled(settingsOf(target, vacuum.severity, name), enabled(vacuum.presets))
  })
}

/** The native default severity: chapter 15's choice, else the first Spectral alias', else warn. */
const nativeSeverity = (rule: CatalogRule): PresetSeverity =>
  rule.native?.severity ?? rule.aliases.find((alias) => alias.spectral !== undefined)?.spectral?.severity ?? "warn"

const nativePreset = (catalog: Catalog, name: string, all: boolean): CellSetting[] =>
  [...catalog.rules.values()]
    .filter((rule) => rule.status === "core")
    .flatMap((rule) => {
      const settings = settingsOf({ rule, alias: null }, nativeSeverity(rule), name)
      return withEnabled(settings, all || rule.native?.recommended === true)
    })

/**
 * The cell settings of a preset, marked `preset` (the merge ranks explicit settings above them, D-55). `mode` is the
 * Spectral `extends` mode of `spectral:*` and `vacuum:*` presets (default `recommended`); Redocly and `fast-lint:*`
 * presets ignore it. Throws `FastLintError("ruleset-invalid")` for an unknown name.
 */
export const presetSettings = (catalog: Catalog, name: string, mode: PresetMode = "recommended"): CellSetting[] => {
  const spectral = SPECTRAL_VERSIONS[name]
  if (spectral !== undefined) return spectralPreset(catalog, name, mode, spectral)
  const redocly = REDOCLY.findIndex((preset) => name === `redocly:${preset}`)
  if (redocly >= 0) return redoclyPreset(catalog, name, redocly)
  if (name.startsWith("vacuum:") && PRESET_NAMES.includes(name)) return vacuumPreset(catalog, name, mode)
  if (name === "fast-lint:recommended" || name === "fast-lint:all")
    return nativePreset(catalog, name, name === "fast-lint:all")
  throw new FastLintError("ruleset-invalid", `Unknown preset "${name}" (known: ${PRESET_NAMES.join(", ")})`)
}
