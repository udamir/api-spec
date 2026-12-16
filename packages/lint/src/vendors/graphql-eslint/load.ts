// Loads graphql-eslint's plugin and ESLint's `Linter` class, and the rule settings of a configuration: the extended
// schema presets (`graphql-eslint:schema-recommended` names the plugin's flat config `flat/schema-recommended`), then
// the configuration's settings of the plugin's rules (`@graphql-eslint/<rule>`, a severity with options).

import { AspecLintError, getProp, isPlainObject } from "../../core/index.ts"
import type { ToolConfig, ToolIO, ToolRuleSetting } from "../contract.ts"
import { loadPackages, type ToolPackage } from "../io.ts"

export const GRAPHQL_ESLINT_PACKAGES: readonly ToolPackage[] = [
  { name: "@graphql-eslint/eslint-plugin", majors: [4] },
  { name: "eslint", majors: [9, 10] },
]

const PREFIX = "graphql-eslint:"
const RULE_PREFIX = "@graphql-eslint/"

/** ESLint's `Linter` (typed from its declarations). */
export interface EslintLinter {
  verify(text: string, config: readonly unknown[], filename: string): unknown[]
}

export interface GraphqlEslintModules {
  readonly plugin: unknown
  readonly parser: unknown
  readonly Linter: new (options: { configType: "flat"; cwd: string }) => EslintLinter
}

/** Imports the plugin and ESLint (rejects with `vendor-missing` when one is not installed). */
export const importGraphqlEslint = async (origin: string, io: ToolIO) => {
  const { modules, versions } = await loadPackages("graphql-eslint", origin, GRAPHQL_ESLINT_PACKAGES, io)
  const [pluginModule, eslint] = modules
  const plugin: unknown = getProp(pluginModule, "default") ?? pluginModule
  const Linter: unknown = getProp(eslint, "Linter") ?? getProp(getProp(eslint, "default"), "Linter")
  const parser = getProp(plugin, "parser")
  if (Linter === undefined || parser === undefined)
    throw new AspecLintError("internal", "the installed graphql-eslint or ESLint lacks the Linter class or the parser")
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shape from ESLint's type declarations
  return { modules: { plugin, parser, Linter: Linter as GraphqlEslintModules["Linter"] }, versions }
}

/** ESLint's severity of a setting written in the configuration's terms (0 error … 3 hint): info and hint warn. */
const eslintSeverity = (value: unknown): "error" | "warn" | "off" => {
  if (value === "off" || value === false || value === -1) return "off"
  return value === "error" || value === 0 ? "error" : "warn"
}

/** A setting's ESLint entry: severity alone, or `[severity, options]`. */
const ruleEntry = (setting: ToolRuleSetting): unknown =>
  setting.options === undefined
    ? eslintSeverity(setting.severity)
    : [eslintSeverity(setting.severity), ...[setting.options].flat()]

/** The rules of the extended presets, later presets over earlier ones. */
const presetRules = (plugin: unknown, config: ToolConfig): Record<string, unknown> => {
  const configs = getProp(plugin, "configs")
  const rules: Record<string, unknown> = {}
  for (const entry of config.extends ?? []) {
    if (entry.kind !== "preset" || entry.mode === "off") continue
    const preset = getProp(configs, `flat/${entry.name.slice(PREFIX.length)}`)
    if (preset === undefined)
      throw new AspecLintError("ruleset-not-found", `Unknown graphql-eslint preset ${entry.name}`)
    const own = getProp(preset, "rules")
    if (isPlainObject(own)) Object.assign(rules, own)
  }
  return rules
}

/** The rules a configuration enables, and the settings that name the plugin's rules. */
export const graphqlRules = (
  modules: GraphqlEslintModules,
  config: ToolConfig,
): { readonly rules: Record<string, unknown>; readonly claimed: ReadonlySet<string> } => {
  const known = getProp(modules.plugin, "rules")
  const rules = presetRules(modules.plugin, config)
  const claimed = new Set<string>()
  for (const setting of config.rules ?? []) {
    if (!setting.name.startsWith(RULE_PREFIX) || getProp(known, setting.name.slice(RULE_PREFIX.length)) === undefined)
      continue
    rules[setting.name] = ruleEntry(setting)
    claimed.add(setting.name)
  }
  return { rules, claimed }
}
