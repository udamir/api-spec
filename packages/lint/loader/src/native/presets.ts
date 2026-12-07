// `aspec:recommended` and `aspec:all` as `extends` entries of `fast-lint.yaml` (roadmap C10): native presets of
// the catalog, compiled when a configuration names one (with the configuration's catalog, implementations and compat;
// the `spectral:*` rules of `@api-spec/lint-rulesets` implement the Spectral-only rules). Loaded only then.

import type { Ruleset } from "@api-spec/lint-core"
import type { Catalog, CompatMode, ImplementationProvider } from "@api-spec/lint-rulesets"
import type { BuiltinUse } from "./collect.ts"

/** What compiling a native preset needs of the configuration's load options. */
export interface PresetSources {
  readonly catalog: () => Promise<Catalog>
  readonly implementations: () => Promise<readonly ImplementationProvider[]>
  readonly compat?: CompatMode | undefined
}

/** The built-in rulesets with the native presets the uses name and `builtins` lacks, compiled. */
export const withNativePresets = async (
  uses: readonly BuiltinUse[],
  builtins: Readonly<Record<string, Ruleset>>,
  options: PresetSources,
): Promise<Readonly<Record<string, Ruleset>>> => {
  const rulesets = await import("@api-spec/lint-rulesets")
  const names = uses
    .filter((use) => use.kind === "builtin" && !Object.hasOwn(builtins, use.name))
    .map((use) => use.name)
    .filter((name) => rulesets.isNativePresetName(name))
  if (names.length === 0) return builtins
  const [catalog, implementations] = await Promise.all([options.catalog(), options.implementations()])
  const compat = options.compat ?? "auto"
  const presets: Record<string, Ruleset> = { ...builtins }
  for (const name of names)
    presets[name] = rulesets.compileNativePreset(name, {
      catalog,
      implementations,
      builtins: rulesets.builtinRulesets,
      compat,
    })
  return presets
}
