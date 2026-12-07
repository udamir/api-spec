// The built-in rulesets by `extends` name. `spectral:oas`, `spectral:asyncapi` and `spectral:arazzo` are presets over
// the unified catalog (stage C1): compiled by the catalog generator (`data/spectral-presets.json`) and linked onto
// their Spectral implementations on first read; under a compat mode other than `auto` and `spectral` they are compiled
// at run time from the API catalog with the native implementations (`native.ts`: the native rule ports and
// parser-js's rules).
// `aspec:protoapi` is buf's defaults.

import { loadCatalog, type CatalogPartName } from "../catalog/load.ts"
import { graphqlPresetOf } from "../catalog/presets.ts"
import { SEVERITY_NAMES, type PresetUse } from "../catalog/describe.ts"
import type { CompatMode } from "../catalog/types.ts"
import PRESETS from "../catalog/data/spectral-presets.json" with { type: "json" }
import { SPECTRAL_IMPLEMENTATIONS, type SpectralPresetName } from "./implementations.ts"
import { loadNativeImplementations } from "./native.ts"
import { compileNativePreset } from "./native-presets.ts"
import { compileSpectralPreset, linkSpectralPreset, readPresetsData, type SpectralPresetsData } from "./presets.ts"
import { protoapiRulesetFor } from "../buf/ruleset.ts"
import type { BuiltinRuleset } from "./types.ts"

/** `aspec:protoapi` with buf's defaults (no `buf.yaml`: version v1, `DEFAULT`). */
export const protoapiRuleset: BuiltinRuleset = protoapiRulesetFor(undefined)

/** `aspec:protoapi`'s use of a protobuf rule (buf's v1 `DEFAULT` without a `buf.yaml`, D-38); undefined when off. */
export const protoapiDefault = (id: string): PresetUse | undefined => {
  const rule = Object.hasOwn(protoapiRuleset.rules, id) ? protoapiRuleset.rules[id] : undefined
  if (rule === undefined || rule.enabled === false || rule.severity === -1) return undefined
  return {
    preset: "aspec:protoapi",
    severities: [{ severity: SEVERITY_NAMES[rule.severity], versions: ["proto"] }],
  }
}

/** The compiled presets of the catalog generator, read on first use. */
let presetRows: SpectralPresetsData["presets"] | undefined

const rowsOf = (name: SpectralPresetName): SpectralPresetsData["presets"][SpectralPresetName] => {
  presetRows ??= readPresetsData(PRESETS).presets
  return presetRows[name]
}

type Build = (name: SpectralPresetName, base: BuiltinRuleset) => BuiltinRuleset

/** The built-in rulesets with presets made by `build`, each on its first read. */
const rulesetsOf = (build: Build): Readonly<Record<string, BuiltinRuleset>> => {
  const built = new Map<SpectralPresetName, BuiltinRuleset>()
  const preset = (name: SpectralPresetName): BuiltinRuleset => {
    let ruleset = built.get(name)
    if (ruleset === undefined) {
      ruleset = build(name, SPECTRAL_IMPLEMENTATIONS[name]())
      built.set(name, ruleset)
    }
    return ruleset
  }
  return Object.freeze({
    get "spectral:oas"(): BuiltinRuleset {
      return preset("spectral:oas")
    },
    get "spectral:asyncapi"(): BuiltinRuleset {
      return preset("spectral:asyncapi")
    },
    get "spectral:arazzo"(): BuiltinRuleset {
      return preset("spectral:arazzo")
    },
    "aspec:protoapi": protoapiRuleset,
  })
}

/** The built-in rulesets by the name a ruleset's `extends` uses (each `spectral:*` preset linked on first read). */
export const builtinRulesets: Readonly<Record<string, BuiltinRuleset>> = rulesetsOf((name, base) =>
  linkSpectralPreset(base, rowsOf(name)),
)

const byCompat = new Map<CompatMode, Promise<Readonly<Record<string, BuiltinRuleset>>>>()

/**
 * The built-in rulesets under a compat mode (design 14 §14.3, D-66): `auto` and `spectral` give `builtinRulesets`
 * (the Spectral presets are in Spectral's profile and ids already); `vacuum` gives vacuum's ids as result codes where a
 * rule has one; `redocly` and `native` change the rules that have such an implementation, every other rule keeps
 * Spectral's (listed in the ruleset's `notes`). Rule names stay Spectral's, so rulesets extending them still override.
 */
export const builtinRulesetsFor = (compat: CompatMode): Promise<Readonly<Record<string, BuiltinRuleset>>> => {
  if (compat === "auto" || compat === "spectral") return Promise.resolve(builtinRulesets)
  let rulesets = byCompat.get(compat)
  if (rulesets === undefined) {
    rulesets = Promise.all([loadCatalog(["api"]), loadNativeImplementations(false)]).then(
      ([catalog, implementations]) =>
        rulesetsOf((name, base) => compileSpectralPreset(name, base, { catalog, compat, implementations })),
    )
    byCompat.set(compat, rulesets)
  }
  return rulesets
}

const nativePresets = new Map<string, Promise<BuiltinRuleset>>()

/** The catalog parts a native preset compiles from: GraphQL's for graphql-eslint's presets and GraphAPI documents. */
const presetParts = (name: string, family: string | undefined): CatalogPartName[] => {
  if (graphqlPresetOf(name) !== undefined) return ["graphql"]
  return family === "graphapi" ? ["api", "graphql"] : ["api"]
}

/**
 * `aspec:recommended`, `aspec:all` or a `graphql-eslint:*` preset under a compat mode, compiled once per (name, mode,
 * parts) on first use from the catalog and the native implementations (both imported then), with the `spectral:*`
 * rules as the implementations of Spectral-only rules (D-56, roadmap C10). For a GraphAPI document (`family`
 * `graphapi`) the `aspec:*` presets have the GraphQL rules too (design 16 §16.6.7); for other documents they are
 * compiled without them, so neither the GraphQL rules nor their catalog part load for them.
 */
export const loadNativePreset = (
  name: string,
  compat: CompatMode = "auto",
  family?: string,
): Promise<BuiltinRuleset> => {
  const parts = presetParts(name, family)
  const key = `${name}\u0000${compat}\u0000${parts.join()}`
  let preset = nativePresets.get(key)
  if (preset === undefined) {
    const graphql = parts.includes("graphql")
    preset = Promise.all([loadCatalog(parts), loadNativeImplementations(graphql)]).then(([catalog, implementations]) =>
      compileNativePreset(name, { catalog, implementations, builtins: builtinRulesets, compat }),
    )
    nativePresets.set(key, preset)
  }
  return preset
}
