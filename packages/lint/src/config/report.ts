// `config print` (design 14 §14.5 step 7): what a loaded native configuration sets: each rule of the native catalog
// it runs with its severity and options and the entries of the configuration files that set it, the rules the
// configuration defines, and the tools it runs beside them.

import { codePointCompare, severityName, toPointer, toSeverity, type Rule, type SeverityOrOff } from "../core/index.ts"
import type { LoadedRuleset } from "./loaded.ts"
import { settingEntries } from "./load.ts"
import type { SettingEntry } from "./native/index.ts"

/** The severity names `config print` shows. */
export type ReportSeverity = "error" | "warn" | "info" | "hint" | "off"

/** An entry of a configuration file that sets a rule. */
export interface ReportSetting {
  readonly file: string
  /** JSON Pointer of the entry in the file. */
  readonly pointer: string
  /** The entry is one of `apis` or `overrides`: it applies to some documents only. */
  readonly scoped: boolean
  /** The severity it sets. */
  readonly severity: ReportSeverity
  readonly options: Readonly<Record<string, unknown>> | null
}

/** A rule of the native catalog the configuration runs, for documents no scoped setting changes. */
export interface ReportRule {
  readonly rule: string
  readonly severity: ReportSeverity
  readonly options: Readonly<Record<string, unknown>>
  readonly settings: readonly ReportSetting[]
}

export interface ConfigReport {
  /** The configuration file. */
  readonly file: string | null
  /** Every file it was read from. */
  readonly files: readonly string[]
  readonly rules: readonly ReportRule[]
  /** The rules the configuration defines (declarative and module rules), with the file that defines each. */
  readonly custom: readonly { readonly name: string; readonly file: string }[]
  /** The configuration files of other tools it runs, and the tool presets it extends (by the file that names them). */
  readonly tools: readonly string[]
}

const severityOf = (value: SeverityOrOff): ReportSeverity => (value === -1 ? "off" : severityName(value))

/** The rules of the native catalog (configured by id) among the rules, by id: the first of each id. */
const catalogRules = (rules: readonly Rule[]): Map<string, Rule> => {
  const byId = new Map<string, Rule>()
  for (const rule of rules)
    if ("withOptions" in rule && rule.code !== undefined && !byId.has(rule.code)) byId.set(rule.code, rule)
  return byId
}

const settingOf = (entry: SettingEntry): ReportSetting => ({
  file: entry.file,
  pointer: toPointer(entry.path),
  scoped: entry.scoped,
  severity: severityOf(toSeverity(entry.value)),
  options: entry.options ?? null,
})

/** What a loaded configuration sets, per rule of the native catalog it runs. */
export const describeConfiguration = async (loaded: LoadedRuleset): Promise<ConfigReport> => {
  const entries = (await settingEntries(loaded)) ?? []
  const byId = catalogRules(Object.values(loaded.ruleset.rules))
  const rules = [...byId]
    .sort(([a], [b]) => codePointCompare(a, b))
    .map(([id, rule]) => ({
      rule: id,
      severity: severityOf(rule.enabled === false ? -1 : rule.severity),
      options: { ...rule.options },
      settings: entries.filter((entry) => entry.rule === id && entry.defines !== true).map(settingOf),
    }))
  const custom = entries
    .filter((entry) => entry.defines === true)
    .map((entry) => ({ name: String(entry.rule), file: entry.file }))
  const tools = (loaded.tools ?? []).map((tool) => tool.file ?? tool.origin)
  return { file: loaded.source, files: loaded.files, rules, custom, tools }
}
