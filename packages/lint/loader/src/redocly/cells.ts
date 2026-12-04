// Redocly governance → catalog cell settings (design 14 §14.2, §14.5): per linted version, each rule id resolves
// through Redocly's alias table to the cells of that version; the setting brings Redocly's severity (an object setting
// without one is `error`, as Redocly's `getRuleSettings`), its options and message, the Redocly profile and the
// Redocly id as display id. Settings the file (or the API block) writes itself are explicit, the rest preset (D-55).

import { isPlainObject } from "@fast-lint/core"
import {
  cellKey,
  resolveRuleId,
  targetSetting,
  targetSettings,
  type Catalog,
  type CellSetting,
  type Setting,
} from "@fast-lint/rulesets"
import { LINTED_VERSIONS, names, rulesFor, type Governance, type LintedVersion, type RuleValue } from "./governance.ts"

const SEVERITIES: ReadonlySet<string> = new Set(["error", "warn", "off"])

/** A configurable rule (`rule/…`), kept for the assertions converter (stage C7). */
export interface ConfigurableRule {
  readonly id: string
  readonly version: LintedVersion
  readonly definition: Readonly<Record<string, unknown>>
}

export interface RedoclyCells {
  /** One setting per cell (several Redocly ids can set one cell: the one that runs wins). */
  readonly cells: Map<string, CellSetting>
  readonly configurable: ConfigurableRule[]
  /** Rule ids no table has (Redocly reports them as unused rules). */
  readonly unknown: string[]
}

/** The severity of a setting (`error` for an object without one) and its options. */
export const settingParts = (value: RuleValue): { severity: string; options: Record<string, unknown> } => {
  if (!isPlainObject(value)) return { severity: value, options: {} }
  const { severity, ...options } = value
  return { severity: typeof severity === "string" ? severity : "error", options }
}

/** True for a severity Redocly accepts for a rule. */
export const isRedoclySeverity = (value: string): boolean => SEVERITIES.has(value)

const outOfScope = (catalog: Catalog, id: string): boolean =>
  [...catalog.outOfScope, ...catalog.notRules].some((rule) => rule.vendor === "redocly" && rule.id === id)

interface CellsInput {
  readonly catalog: Catalog
  readonly governance: Governance
  readonly own: readonly Governance[]
  /** The configuration file (the settings' layer). */
  readonly layer: string
}

const runs = (item: CellSetting): boolean => item.setting.enabled && item.setting.severity !== -1

const add = (out: RedoclyCells, item: CellSetting): void => {
  const key = cellKey(item.cell)
  const known = out.cells.get(key)
  if (known === undefined || runs(item) || !runs(known)) out.cells.set(key, item)
}

const strengthOf = (input: CellsInput, version: LintedVersion, id: string): Setting["strength"] =>
  input.own.some((own) => names(own, version, id)) ? "explicit" : "preset"

const versionCells = (input: CellsInput, version: LintedVersion, out: RedoclyCells): void => {
  for (const [id, value] of Object.entries(rulesFor(input.governance, version))) {
    if (id.startsWith("rule/")) {
      if (isPlainObject(value)) out.configurable.push({ id, version, definition: value })
      continue
    }
    const resolution = resolveRuleId(input.catalog, "redocly", id)
    if (resolution === undefined) {
      if (!outOfScope(input.catalog, id) && !id.includes("/") && !out.unknown.includes(id)) out.unknown.push(id)
      continue
    }
    const { severity, options } = settingParts(value)
    const strength = strengthOf(input, version, id)
    for (const target of resolution.targets) {
      const setting = targetSetting(target, { severity, options, strength, layer: input.layer })
      for (const item of targetSettings(target, setting, [version])) add(out, item)
    }
  }
}

/** The cell settings of a merged Redocly configuration, and the configurable rules it enables. */
export const redoclyCells = (input: CellsInput): RedoclyCells => {
  const out: RedoclyCells = { cells: new Map(), configurable: [], unknown: [] }
  for (const version of LINTED_VERSIONS) versionCells(input, version, out)
  return out
}
