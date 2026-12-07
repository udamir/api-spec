// `explain` (design 14 §14.7 "Explainability", roadmap C10): what a rule is (catalog metadata, the native options, the
// vendors it comes from, the presets that enable it) and how the configuration a linter with these options would use
// sets it: the given ruleset, else the discovered files, else `aspec:recommended` (the default), with the winning
// setting of each cell group, how it won and every file's setting (the layers of `config print`, D-55).

import { presetName, type SeverityOrOff } from "@api-spec/lint-core"
import { describeConfiguration, type ConfigReport, type ReportRule, type ReportSetting } from "@api-spec/lint-loader"
import type {
  Catalog,
  CatalogRule,
  NativeOption,
  PresetUse,
  RuleDescription,
  RuleMatch,
  Setting,
  Vendor,
} from "@api-spec/lint-rulesets"
import { DEFAULT_RULESET, rulesetsModule } from "./builtin.ts"
import { discoverChoice, loadChoice } from "./select.ts"
import type { LintOptions } from "./types.ts"

/** How the configuration sets a rule. */
export interface RuleConfiguration {
  /**
   * `default`: no configuration (`aspec:recommended`; protobuf modules `aspec:protoapi`); `builtin`: a built-in
   * ruleset by name; `files`: the given or discovered configuration files.
   */
  readonly kind: "default" | "builtin" | "files"
  /** The built-in ruleset, or the configuration files (highest precedence first). */
  readonly sources: readonly string[]
  /** Each group of the rule's cells with its winning setting and every file's; empty when nothing sets the rule. */
  readonly settings: readonly ReportRule[]
}

export interface RuleExplanation extends RuleDescription {
  /** The vendors whose id the query is; empty for the canonical id. */
  readonly writtenAs: readonly Vendor[]
  /** The native implementation's options: defaults and expected values. */
  readonly nativeOptions: readonly NativeOption[]
  readonly configuration: RuleConfiguration
  /** The rule's page of the generated documentation, relative to the repository root. */
  readonly documentation: string
}

export interface Explanation {
  /** The id as asked. */
  readonly query: string
  /** The catalog rules the id names (several for a vendor id that covers several rules). */
  readonly rules: readonly RuleExplanation[]
  /** The configuration's own rules of that name (not catalog rules), with their files. */
  readonly custom: readonly { readonly name: string; readonly layer: string }[]
}

const SEVERITIES: Readonly<Record<SeverityOrOff, ReportSetting["severity"]>> = {
  [-1]: "off",
  0: "error",
  1: "warn",
  2: "info",
  3: "hint",
}

const printed = (layer: string, setting: Setting): ReportSetting => ({
  layer,
  enabled: setting.enabled && setting.severity !== -1,
  severity: SEVERITIES[setting.severity],
  id: setting.displayId,
  profile: setting.profile,
  strength: setting.strength,
  options: setting.options,
})

/** A built-in preset's settings of one rule, grouped by facet and setting (as `config print` groups cells). */
const presetReport = (catalog: Catalog, preset: string, rule: string, presetSettings: PresetSettings): ReportRule[] => {
  const groups = new Map<string, ReportRule & { versions: ReportRule["versions"][number][] }>()
  for (const { cell, setting } of presetSettings(catalog, preset)) {
    if (cell.rule !== rule) continue
    const winner = printed(preset, setting)
    const key = JSON.stringify([cell.facet, winner])
    const known = groups.get(key)
    if (known === undefined)
      groups.set(key, {
        rule,
        versions: [cell.version],
        facet: cell.facet,
        decision: "single",
        winner,
        settings: [winner],
      })
    else known.versions.push(cell.version)
  }
  return [...groups.values()]
}

type PresetSettings = Awaited<ReturnType<typeof rulesetsModule>>["presetSettings"]

/** `aspec:protoapi`'s setting of a protobuf rule, as a report. */
const protoapiReport = (rule: string, use: PresetUse | undefined): ReportRule[] => {
  const severity = use?.severities[0]?.severity
  const winner: ReportSetting = {
    layer: "aspec:protoapi",
    enabled: severity !== undefined,
    severity: severity ?? "off",
    id: rule,
    profile: "native",
    strength: "preset",
    options: {},
  }
  return [{ rule, versions: ["proto"], facet: null, decision: "single", winner, settings: [winner] }]
}

/** What the configuration of the options is: none (the default), a built-in ruleset by name, or loaded files. */
type Source =
  | { readonly kind: "default" }
  | { readonly kind: "builtin"; readonly name: string }
  | { readonly kind: "buf"; readonly files: readonly string[] }
  | { readonly kind: "files"; readonly report: ConfigReport }

const sourceOf = async (options: LintOptions, presets: readonly string[]): Promise<Source> => {
  const given = typeof options.ruleset === "string" ? presetName(options.ruleset) : options.ruleset
  if (typeof given === "string" && presets.includes(given)) return { kind: "builtin", name: given }
  const choice =
    given !== undefined
      ? await loadChoice(given, options)
      : options.discover === false
        ? undefined
        : await discoverChoice(options)
  if (choice === undefined) return { kind: "default" }
  if (choice.kind === "protoapi") return { kind: "builtin", name: "aspec:protoapi" }
  // a `buf.yaml` is never discovered: it is the given file
  if (choice.kind === "buf") return { kind: "buf", files: [given].filter((item) => typeof item === "string") }
  return { kind: "files", report: await describeConfiguration(choice.loaded, options.loader) }
}

type Module = Awaited<ReturnType<typeof rulesetsModule>>

/** How the configuration sets a rule: a built-in ruleset's settings, or the loaded configuration's report. */
const configurationOf = (module: Module, catalog: Catalog, source: Source, rule: CatalogRule): RuleConfiguration => {
  const builtin = (preset: string): ReportRule[] =>
    rule.versions.includes("proto")
      ? protoapiReport(rule.id, module.protoapiDefault(rule.id))
      : presetReport(catalog, preset, rule.id, module.presetSettings)
  if (source.kind === "default")
    return { kind: "default", sources: [DEFAULT_RULESET], settings: builtin(DEFAULT_RULESET) }
  if (source.kind === "builtin") return { kind: "builtin", sources: [source.name], settings: builtin(source.name) }
  if (source.kind === "buf") return { kind: "files", sources: source.files, settings: [] }
  return {
    kind: "files",
    sources: source.report.layers.map((layer) => layer.file),
    settings: source.report.rules.filter((item) => item.rule === rule.id),
  }
}

/** The catalog rules an id names; none when it is not a catalog id but the configuration's own rule. */
const matchesOf = (module: Module, catalog: Catalog, id: string, custom: Explanation["custom"]): RuleMatch[] => {
  try {
    return module.rulesNamed(catalog, id)
  } catch (error) {
    if (custom.length === 0) throw error
    return []
  }
}

/**
 * Explains the rule `id` (a canonical id or any vendor's id) under the configuration of `options` (`ruleset`, `cwd`,
 * `discover`, `loader`; the default `aspec:recommended` without one). An id that is neither a catalog rule nor a
 * rule of the configuration rejects with `AspecLintError("unsupported-input")`.
 */
export const explain = async (id: string, options: LintOptions = {}): Promise<Explanation> => {
  const module = await rulesetsModule()
  const catalog = await module.loadCatalog()
  const source = await sourceOf(options, module.PRESET_NAMES)
  const custom = source.kind === "files" ? source.report.custom.filter((rule) => rule.name === id) : []
  const rules = await Promise.all(
    matchesOf(module, catalog, id, custom).map(async ({ rule, vendors }): Promise<RuleExplanation> => {
      const more = module.protoapiDefault(rule.id)
      return {
        ...module.describeRule(catalog, rule, more === undefined ? [] : [more]),
        writtenAs: vendors,
        nativeOptions: await module.nativeOptions(rule.id),
        configuration: configurationOf(module, catalog, source, rule),
        documentation: `docs/rules/${rule.id}.md`,
      }
    }),
  )
  return { query: id, rules, custom }
}
