// `explain`: what a rule of the native catalog is (category, families and versions, presets, default severity, options
// with their defaults) and how the configuration a linter with these options would use sets it: the given ruleset,
// else the discovered files, else `aspec:recommended` (the default), with the rule's severity and options for
// documents no scoped setting changes, and every entry of the configuration files that sets it.

import {
  AspecLintError,
  severityName,
  toPointer,
  toSeverity,
  type NativeRule,
  type Rule,
  type Ruleset,
  type SeverityOrOff,
} from "../core/index.ts"
import { settingEntries, type SettingEntry } from "../config/index.ts"
import type { RuleDoc } from "../native/index.ts"
import type { Explanation, RuleConfiguration, RuleExplanation, RuleOption, RuleSetting } from "../explain-types.ts"
import { builtinRuleset, DEFAULT_RULESET } from "./builtin.ts"
import { discoverChoice, loadChoice, type Choice } from "./select.ts"
import type { LintOptions } from "./types.ts"

export type { Explanation, RuleConfiguration, RuleExplanation } from "../explain-types.ts"

const severityText = (severity: SeverityOrOff): string => (severity === -1 ? "off" : severityName(severity))

/** What the configuration of the options is: none (the default), a built-in ruleset by name, or files. */
interface Source {
  readonly kind: RuleConfiguration["kind"]
  readonly sources: readonly string[]
  /** The rules that run for documents no scoped setting changes (none when only external tools lint). */
  readonly ruleset: Ruleset | undefined
  /** The entries of a native configuration that set rules. */
  readonly entries: readonly SettingEntry[]
}

const choiceSource = async (choice: Choice): Promise<Source> => {
  if (choice.kind === "tools")
    return { kind: "files", sources: choice.tools.map((tool) => tool.origin), ruleset: undefined, entries: [] }
  const { loaded } = choice
  return {
    kind: "files",
    sources: loaded.files,
    ruleset: loaded.ruleset,
    entries: (await settingEntries(loaded)) ?? [],
  }
}

const sourceOf = async (options: LintOptions): Promise<Source> => {
  const given = options.ruleset
  if (typeof given === "string" && given.startsWith("aspec:"))
    return { kind: "builtin", sources: [given], ruleset: await builtinRuleset(given), entries: [] }
  const choice =
    given !== undefined
      ? await loadChoice(given, options)
      : options.discover === false
        ? undefined
        : await discoverChoice(options)
  return choice === undefined
    ? { kind: "default", sources: [DEFAULT_RULESET], ruleset: await builtinRuleset(DEFAULT_RULESET), entries: [] }
    : choiceSource(choice)
}

/** A catalog rule of the ruleset (it can take options). */
const isCatalogRule = (rule: Rule): rule is NativeRule => "withOptions" in rule

/** The rule's severity and options in the ruleset: its first catalog rule of that id, `off` when none runs. */
const effective = (ruleset: Ruleset | undefined, doc: RuleDoc): Pick<RuleConfiguration, "severity" | "options"> => {
  const rule = Object.values(ruleset?.rules ?? {})
    .filter(isCatalogRule)
    .find((item) => item.code === doc.id)
  const defaults = Object.fromEntries(doc.options.map((option) => [option.name, option.default]))
  if (rule === undefined) return { severity: "off", options: defaults }
  const severity = rule.enabled === false ? -1 : rule.severity
  return { severity: severityText(severity), options: { ...rule.options } }
}

const presetName = (preset: string): string => `aspec:${preset}`

/** The entries that set the rule: `extends` entries of presets that have it, and settings of its id. */
const settingsOf = (entries: readonly SettingEntry[], doc: RuleDoc): RuleSetting[] =>
  entries.flatMap((entry): RuleSetting[] => {
    const base = { file: entry.file, pointer: toPointer(entry.path), scoped: entry.scoped }
    if (entry.extends !== undefined)
      return doc.presets.map(presetName).includes(entry.extends)
        ? [{ ...base, preset: entry.extends, severity: null, options: null }]
        : []
    if (entry.rule !== doc.id || entry.defines === true) return []
    return [
      {
        ...base,
        preset: null,
        severity: severityText(toSeverity(entry.value)),
        options: entry.options ?? null,
      },
    ]
  })

const optionsOf = (doc: RuleDoc): RuleOption[] =>
  doc.options.map((option) => ({
    name: option.name,
    type: option.type,
    default: option.default,
    summary: option.summary,
    values: option.values ?? null,
  }))

/**
 * Explains the rule `id` of the native catalog under the configuration of `options` (`ruleset`, `cwd`, `discover`,
 * `loader`; the default `aspec:recommended` without one). An id that is neither a catalog rule nor a rule of the
 * configuration rejects with `AspecLintError("unsupported-input")`.
 */
export const explain = async (id: string, options: LintOptions = {}): Promise<Explanation> => {
  const { defaultSeverity, nativeRuleDocs, loadNativeCatalog } = await import("../native/index.ts")
  const doc = (await nativeRuleDocs()).find((item) => item.id === id)
  const source = await sourceOf(options)
  const custom = source.entries
    .filter((entry) => entry.defines === true && entry.rule === id)
    .map((entry) => ({ name: id, layer: entry.file }))
  if (doc === undefined) {
    if (custom.length === 0) throw new AspecLintError("unsupported-input", `Unknown rule "${id}"`)
    return { query: id, rules: [], custom }
  }
  const [spec] = (await loadNativeCatalog()).byId(id)
  const rule: RuleExplanation = {
    id: doc.id,
    summary: doc.summary,
    category: doc.category,
    pack: doc.pack ?? null,
    families: doc.families,
    versions: doc.versions,
    presets: doc.presets.map(presetName),
    /* v8 ignore next -- a rule page has a spec */
    severity: spec === undefined ? "warn" : defaultSeverity(spec),
    options: optionsOf(doc),
    configuration: {
      kind: source.kind,
      sources: source.sources,
      ...effective(source.ruleset, doc),
      settings: settingsOf(source.entries, doc),
    },
    documentation: `docs/rules/${doc.id}.md`,
  }
  return { query: id, rules: [rule], custom }
}
