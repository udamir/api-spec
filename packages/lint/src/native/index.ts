// The native catalog: aspec lint's own rules for OpenAPI, AsyncAPI, Arazzo, GraphQL schemas and protobuf, their
// registry, presets and rule-page data. Loaded only through `import()` (the configuration loader and the linter).

import { AspecLintError, codePointCompare, type Ruleset, type Severity } from "../core/index.ts"
import { ruleDocs, type RuleDoc } from "./catalog/docs.ts"
import { compilePreset, compileSelection, presetOf } from "./catalog/presets.ts"
import { loadNativeCatalog } from "./catalog/registry.ts"

export { defaultSeverity, defineNativeRule, toRuleDefinition } from "./catalog/define.ts"
export { ruleDocs, type RuleDoc, type RuleOptionDoc } from "./catalog/docs.ts"
export { checkDeclarations, defaultsOf, resolveOptions } from "./catalog/options.ts"
export {
  compilePreset,
  compileRules,
  compileSelection,
  PRESET_NAMES,
  PRESET_PREFIX,
  presetOf,
  presetsOf,
  type PresetName,
  type PresetRule,
} from "./catalog/presets.ts"
export { buildCatalog, checkSpecs, loadNativeCatalog, type NativeCatalog } from "./catalog/registry.ts"
export type * from "./catalog/types.ts"

/** The ruleset of a preset by name (`aspec:recommended`); an unknown name rejects with `ruleset-not-found`. */
export const loadNativePreset = async (name: string): Promise<Ruleset> => {
  const preset = presetOf(name)
  if (preset === undefined) throw new AspecLintError("ruleset-not-found", `Unknown built-in ruleset ${name}`)
  return compilePreset(await loadNativeCatalog(), preset)
}

/** The rule-page data of every rule of the native catalog, in id order. */
export const nativeRuleDocs = async (): Promise<RuleDoc[]> => ruleDocs(await loadNativeCatalog())

/**
 * The ruleset of exactly the rules with the given ids, every one at `severity` (default: its own); an id the catalog does
 * not have rejects with `ruleset-invalid` naming every such id.
 */
export const loadNativeSelection = async (ids: readonly string[], severity?: Severity): Promise<Ruleset> => {
  const catalog = await loadNativeCatalog()
  const unknown = [...new Set(ids.filter((id) => catalog.byId(id).length === 0))].sort(codePointCompare)
  if (unknown.length > 0)
    throw new AspecLintError("ruleset-invalid", `Unknown native rules: ${unknown.map((id) => `"${id}"`).join(", ")}`)
  return compileSelection(catalog, ids, severity)
}
