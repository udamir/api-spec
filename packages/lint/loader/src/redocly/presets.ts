// Redocly's built-in configurations (`minimal`, `recommended`, `recommended-strict`, `all`, `spec`; Redocly CLI 2.87.0,
// MIT, `config/*.ts`) as governance: the per-version severities are the catalog's Redocly preset rows, the common
// `rules` and the presets' rule options are the few entries the rows do not hold.

import type { Catalog, RedoclyPresetRow } from "@api-spec/lint-rulesets"
import {
  LINTED_VERSIONS,
  VERSION_SECTIONS,
  type Governance,
  type LintedVersion,
  type RulesMap,
  type SectionName,
} from "./governance.ts"

/** The built-in configuration names, in the order of the catalog's preset rows. */
export const REDOCLY_PRESETS = ["minimal", "recommended", "recommended-strict", "all", "spec"] as const

export type RedoclyPresetName = (typeof REDOCLY_PRESETS)[number]

export const isRedoclyPreset = (name: string): name is RedoclyPresetName =>
  REDOCLY_PRESETS.some((preset) => preset === name)

/** Every built-in configuration starts with these common rules. */
const COMMON: RulesMap = { struct: "error", "no-unresolved-refs": "error" }

const JSON_ONLY = { allowedValues: ["application/json"] }
const OPEN_API = ["oas2", "oas3_0", "oas3_1", "oas3_2"] as const

/** Rule options of the built-in configurations: (preset, version, rule) → options. */
const OPTIONS: readonly (readonly [RedoclyPresetName, LintedVersion, string, Readonly<Record<string, unknown>>])[] = [
  ...(["minimal", "recommended", "recommended-strict", "spec"] as const).map(
    (preset) => [preset, "oas3_0", "no-invalid-media-type-examples", { allowAdditionalProperties: false }] as const,
  ),
  ...OPEN_API.flatMap((version) =>
    ["request-mime-type", "response-mime-type"].map((rule) => ["all", version, rule, JSON_ONLY] as const),
  ),
]

const rowEntries = (catalog: Catalog): [string, LintedVersion, RedoclyPresetRow][] =>
  [...catalog.rules.values()].flatMap((rule) =>
    rule.aliases.flatMap((alias) =>
      LINTED_VERSIONS.flatMap((version): [string, LintedVersion, RedoclyPresetRow][] => {
        const row = alias.vendor === "redocly" ? alias.redocly?.[version] : undefined
        return row === undefined ? [] : [[alias.id, version, row]]
      }),
    ),
  )

/** A built-in configuration as Redocly writes it. */
export const redoclyPreset = (catalog: Catalog, name: RedoclyPresetName): Governance => {
  const index = REDOCLY_PRESETS.indexOf(name)
  const governance: Governance = { rules: { ...COMMON } }
  const section = (version: LintedVersion): RulesMap => {
    const key: SectionName = VERSION_SECTIONS[version]
    governance[key] ??= {}
    return governance[key]
  }
  for (const [rule, version, row] of rowEntries(catalog)) {
    const severity = row[index]
    if (severity != null) section(version)[rule] = severity
  }
  for (const [, version, rule, options] of OPTIONS.filter(([preset]) => preset === name)) {
    const value = section(version)[rule]
    if (typeof value === "string") section(version)[rule] = { severity: value, ...options }
  }
  return governance
}
