// The merge of layers (design 14 §14.5, chapter 15 §15.8, D-55). Per cell: an explicit setting (named in a file's
// rules, version sections or overrides) beats a preset setting (from `extends`). Ordered layers (`fast-lint.yaml` and
// the files of its `import:` list) then take the highest layer's setting. Vendor files found next to each other have no
// order: a cell set by one of them follows it; a cell several of them set with the same strength runs the native rule
// once, enabled if any enables it, at the stricter severity, under the canonical id — unless the settings have the same
// effect and the rule is common to the vendors (chapter 15's "common" behaviour), when either is taken.

import { itemAt, type SeverityOrOff } from "@api-spec/lint-core"
import { cellKey, type Catalog, type CatalogRule, type CellSetting, type Setting } from "@api-spec/lint-rulesets"
import type { Decision, LayerSetting, LayerView, MergedCell } from "./types.ts"

/** A layer's view with the layer's name. */
export interface NamedView {
  readonly layer: string
  readonly view: LayerView
}

export interface MergeOptions {
  readonly catalog: Catalog
  /** The views, highest precedence first when `ordered`. */
  readonly views: readonly NamedView[]
  /** True when the layers have an order (a `fast-lint.yaml` and its `import:` list), false for vendor files alone. */
  readonly ordered: boolean
}

/** The setting runs: enabled and not off. */
const effective = (setting: Setting): boolean => setting.enabled && setting.severity !== -1

/** Same effect: both off, or both on with the same severity (chapter 15 §15.8). */
const sameEffect = (settings: readonly LayerSetting[]): boolean => {
  const first = itemAt(settings, 0).setting
  return settings.every(({ setting }) => {
    const on = effective(setting)
    return on === effective(first) && (!on || setting.severity === first.severity)
  })
}

/** The stricter of the severities (error < warn < info < hint); off only when every one is off. */
const stricter = (severities: readonly SeverityOrOff[]): SeverityOrOff => {
  const on = severities.filter((severity) => severity !== -1)
  return on.length === 0 ? -1 : on.reduce((a, b) => (b < a ? b : a))
}

/** The native rule once for a cell several vendor files set differently (D-55); the candidates have one strength. */
const nativeSetting = (rule: CatalogRule, candidates: readonly LayerSetting[]): Setting => {
  const running = candidates.filter(({ setting }) => effective(setting))
  const pool = running.length > 0 ? running : candidates
  return {
    enabled: running.length > 0,
    severity: stricter(pool.map(({ setting }) => setting.severity)),
    options: {},
    profile: "native",
    displayId: rule.id,
    strength: candidates.some(({ setting }) => setting.strength === "explicit") ? "explicit" : "preset",
    origin: { vendor: "aspec", layer: candidates.map(({ layer }) => layer).join(" + "), alias: null },
  }
}

interface Choice {
  readonly winner: Setting
  readonly decision: Decision
}

const orderedChoice = (settings: readonly LayerSetting[], candidates: readonly LayerSetting[]): Choice => {
  const winner = itemAt(candidates, 0)
  if (sameEffect(settings)) return { winner: winner.setting, decision: "same" }
  return { winner: winner.setting, decision: candidates.length < settings.length ? "explicit" : "precedence" }
}

const unorderedChoice = (rule: CatalogRule, settings: readonly LayerSetting[], candidates: readonly LayerSetting[]) => {
  const first = itemAt(candidates, 0)
  if (candidates.length === 1) return { winner: first.setting, decision: "explicit" as const }
  if (sameEffect(candidates) && rule.native?.behaviour === "common")
    return { winner: first.setting, decision: sameEffect(settings) ? ("same" as const) : ("explicit" as const) }
  return { winner: nativeSetting(rule, candidates), decision: "native" as const }
}

const choose = (rule: CatalogRule, settings: readonly LayerSetting[], ordered: boolean): Choice => {
  if (settings.length === 1) return { winner: itemAt(settings, 0).setting, decision: "single" }
  const explicit = settings.filter(({ setting }) => setting.strength === "explicit")
  const candidates = explicit.length > 0 ? explicit : settings
  return ordered ? orderedChoice(settings, candidates) : unorderedChoice(rule, settings, candidates)
}

/** Every cell's settings across the views, in view order. */
const collect = (views: readonly NamedView[]): Map<string, { cell: CellSetting["cell"]; settings: LayerSetting[] }> => {
  const cells = new Map<string, { cell: CellSetting["cell"]; settings: LayerSetting[] }>()
  for (const { layer, view } of views)
    for (const { cell, setting } of view.cells) {
      const key = cellKey(cell)
      const entry = cells.get(key) ?? { cell, settings: [] }
      entry.settings.push({ layer, setting })
      cells.set(key, entry)
    }
  return cells
}

/** The merged cells: each cell's winner, how it was chosen and every layer's setting. */
export const mergeViews = ({ catalog, views, ordered }: MergeOptions): MergedCell[] =>
  [...collect(views).values()].flatMap(({ cell, settings }) => {
    const rule = catalog.rules.get(cell.rule)
    if (rule === undefined) return []
    return [{ cell, ...choose(rule, settings, ordered), settings }]
  })

/** True when two layers set the cell to different effects (the run's one-line note counts these). */
export const isConflict = (merged: MergedCell): boolean => merged.decision !== "single" && merged.decision !== "same"
