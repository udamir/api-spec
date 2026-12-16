// The native catalog in `aspec-lint.yaml`: its presets (`aspec:spec`, `aspec:recommended`, `aspec:all`,
// `aspec:security`) as `extends` entries, and its rules outside the extended presets that settings name by id. Both are
// compiled from `src/native` (loaded only then); a catalog rule is configured by id with `{ severity, options }` (the
// options checked against the rule's declarations).

import { AspecLintError, toSeverity, type Format, type Rule, type Ruleset } from "../../core/index.ts"
import type { PresetRule } from "../../native/index.ts"
import type { ConfigError } from "../errors.ts"
import { errorAt, type BuiltinUse, type Operation } from "./collect.ts"

/** The namespace of the native presets. */
export const PRESET_PREFIX = "aspec:"

/** The native presets the uses name, compiled. */
export const withNativePresets = async (uses: readonly BuiltinUse[]): Promise<Readonly<Record<string, Ruleset>>> => {
  const names = uses
    .filter((use) => use.kind === "builtin" && use.name.startsWith(PRESET_PREFIX))
    .map((use) => use.name)
  if (names.length === 0) return {}
  const { loadNativePreset } = await import("../../native/index.ts")
  const presets: Record<string, Ruleset> = {}
  for (const name of names) {
    try {
      presets[name] = await loadNativePreset(name)
    } catch {
      // an unknown preset name: `extends` reports it as an unknown built-in ruleset
    }
  }
  return presets
}

/** True for a rule of the native catalog. */
export const isPresetRule = (rule: Rule): rule is PresetRule => "withOptions" in rule

/**
 * A rule of the native catalog with a setting applied: its options (checked against the declarations; an error is
 * reported at the setting and the rule is kept), then its severity (`off` disables it; a setting of options only keeps
 * it).
 */
export const applyPresetSetting = (
  rule: PresetRule,
  operation: Extract<Operation, { kind: "set" }>,
  errors: ConfigError[],
): PresetRule => {
  let configured = rule
  if (operation.options !== undefined) {
    try {
      const next = rule.withOptions(operation.options)
      configured = {
        ...next,
        severity: rule.severity,
        ...(rule.enabled === undefined ? {} : { enabled: rule.enabled }),
      }
    } catch (error) {
      /* v8 ignore next -- withOptions throws AspecLintError only */
      if (!(error instanceof AspecLintError)) throw error
      errors.push(errorAt(operation.place, error.message, "invalid-rule"))
    }
  }
  if (operation.value === undefined) return configured
  const severity = toSeverity(operation.value)
  return severity === -1 ? { ...configured, enabled: false } : { ...configured, severity, enabled: true }
}

/** `formats` with the formats of the catalog rules among `rules` after them, each once. */
export const withCatalogFormats = (formats: Ruleset["formats"], rules: Readonly<Record<string, Rule>>): Format[] => {
  const out = [...formats]
  for (const rule of Object.values(rules))
    if (isPresetRule(rule)) for (const format of rule.formats ?? []) if (!out.includes(format)) out.push(format)
  return out
}

/** What adding the catalog rules settings name needs: the settings no rule of the IR took, at the top and scoped. */
export interface CatalogSettings {
  /** Settings of the configuration's top level (and the files it extends) naming no rule of the IR, in order. */
  readonly root: readonly Operation[]
  /** Settings of `apis` and `overrides` entries naming no rule of the IR, in order. */
  readonly scoped: readonly Operation[]
}

/**
 * Adds to `rules` the rules of the native catalog that settings name outside the extended presets (every spec of an
 * id: `<id>`, `<id>#2`, …), and applies the top-level settings to them with `apply`. A rule a top-level setting names
 * starts enabled at its default severity; one that only `apis` or `overrides` name starts disabled, and their settings
 * enable it for their documents. The scoped settings are applied to a copy once, so their errors are reported at load. Returns the settings
 * that name no catalog rule either, in order.
 */
export const withCatalogRules = async (
  rules: Record<string, Rule>,
  settings: CatalogSettings,
  apply: (rules: Record<string, Rule>, operations: readonly Operation[]) => void,
): Promise<Operation[]> => {
  const all = [...settings.root, ...settings.scoped]
  if (all.length === 0) return []
  const { compileRules, loadNativeCatalog } = await import("../../native/index.ts")
  const catalog = await loadNativeCatalog()
  const known = new Set(all.filter((operation) => catalog.byId(operation.name).length > 0).map(({ name }) => name))
  if (known.size === 0) return all
  const named = new Set(settings.root.map((operation) => operation.name))
  for (const id of known)
    for (const [name, rule] of Object.entries(compileRules(catalog, [id])))
      rules[name] = named.has(id) ? rule : { ...rule, enabled: false }
  apply(
    rules,
    settings.root.filter((operation) => known.has(operation.name)),
  )
  // the scoped settings are checked once here (their documents apply them again)
  apply(
    { ...rules },
    settings.scoped.filter((operation) => known.has(operation.name)),
  )
  return all.filter((operation) => !known.has(operation.name))
}
