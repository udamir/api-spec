// `config print` (design 14 §14.5 step 7): every configuration file with its precedence, each catalog cell's winning
// setting with how it won and every file's setting of it, the custom rules, and the notes. A configuration that is not
// merged (one Spectral ruleset, a `fast-lint.yaml` without catalog settings or imports) is shown as its one layer.

import type { SeverityOrOff } from "@api-spec/lint-core"
import type { Catalog, Dialect, Setting, Version } from "@api-spec/lint-rulesets"
import type { LoadedRuleset } from "../definition/compile.ts"
import { importedInner } from "./imported.ts"
import { LayeredRuleset } from "./loaded.ts"
import { mergeViews } from "./merge.ts"
import { spectralLayer } from "./spectral.ts"
import type { Decision, Layer, MergedCell } from "./types.ts"

/** A setting as printed. */
export interface ReportSetting {
  readonly layer: string
  readonly enabled: boolean
  readonly severity: "error" | "warn" | "info" | "hint" | "off"
  readonly id: string
  readonly profile: Setting["profile"]
  readonly strength: Setting["strength"]
  readonly options: Readonly<Record<string, unknown>>
}

/** One rule's cells with the same winner and the same settings. */
export interface ReportRule {
  readonly rule: string
  readonly versions: readonly Version[]
  readonly facet: string | null
  readonly decision: Decision
  readonly winner: ReportSetting
  readonly settings: readonly ReportSetting[]
}

export interface ConfigReport {
  /** The files, highest precedence first when `ordered`. */
  readonly layers: readonly { readonly file: string; readonly dialect: Dialect }[]
  readonly ordered: boolean
  readonly rules: readonly ReportRule[]
  /** Rules outside the catalog, by name, with their file. */
  readonly custom: readonly { readonly name: string; readonly layer: string }[]
  readonly notes: readonly string[]
}

const SEVERITY_NAMES: Readonly<Record<SeverityOrOff, ReportSetting["severity"]>> = {
  [-1]: "off",
  0: "error",
  1: "warn",
  2: "info",
  3: "hint",
}

const printed = (layer: string, setting: Setting): ReportSetting => ({
  layer,
  enabled: setting.enabled && setting.severity !== -1,
  severity: SEVERITY_NAMES[setting.severity],
  id: setting.displayId,
  profile: setting.profile,
  strength: setting.strength,
  options: setting.options,
})

/** Cells of a rule grouped by everything printed about them. */
const grouped = (merged: readonly MergedCell[]): ReportRule[] => {
  const rules = new Map<string, ReportRule & { versions: Version[] }>()
  for (const item of merged) {
    const winner = printed(item.winner.origin.layer, item.winner)
    const settings = item.settings.map(({ layer, setting }) => printed(layer, setting))
    const key = JSON.stringify([item.cell.rule, item.cell.facet, item.decision, winner, settings])
    const known = rules.get(key)
    if (known === undefined)
      rules.set(key, {
        rule: item.cell.rule,
        versions: [item.cell.version],
        facet: item.cell.facet,
        decision: item.decision,
        winner,
        settings,
      })
    else known.versions.push(item.cell.version)
  }
  return [...rules.values()]
}

const customOf = (layers: readonly Layer[]): ConfigReport["custom"] =>
  layers.flatMap((layer) => layer.view(null, []).custom.map((name) => ({ name, layer: layer.file })))

/** The report of a merged configuration. */
const layeredReport = (loaded: LayeredRuleset): ConfigReport => ({
  layers: loaded.layers.map(({ file, dialect }) => ({ file, dialect })),
  ordered: loaded.ordered,
  rules: grouped(loaded.merged),
  custom: customOf(loaded.layers),
  notes: loaded.notes,
})

/** The report of any loaded configuration; `layerOf` makes the one layer of a configuration that is not merged. */
export const configReport = (
  catalog: Catalog,
  loaded: LoadedRuleset,
  layerOf?: (loaded: LoadedRuleset) => Layer | undefined,
): ConfigReport => {
  const inner = importedInner(loaded)
  if (inner !== undefined) return configReport(catalog, inner, layerOf)
  if (loaded instanceof LayeredRuleset) return layeredReport(loaded)
  const layer = layerOf?.(loaded) ?? spectralLayer(catalog, loaded, loaded.source ?? "<ruleset>")
  const merged = mergeViews({ catalog, views: [{ layer: layer.file, view: layer.view(null, []) }], ordered: true })
  return {
    layers: [{ file: layer.file, dialect: layer.dialect }],
    ordered: true,
    rules: grouped(merged),
    custom: customOf([layer]),
    notes: loaded.notes ?? [],
  }
}
