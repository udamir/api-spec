// The built-in rulesets by `extends` name. `spectral:oas`, `spectral:asyncapi` and `spectral:arazzo` are presets over
// the unified catalog (stage C1): compiled by the catalog generator (`data/spectral-presets.json`) and linked onto
// their Spectral implementations on first read; under a compat mode other than `auto` and `spectral` they are compiled
// at run time from the API catalog with the native implementations (`native.ts`: the native rule ports and
// parser-js's rules).
// `fast-lint:protoapi` is buf's defaults.

import { loadCatalog } from "./catalog/load.ts"
import { SEVERITY_NAMES, type PresetUse } from "./catalog/describe.ts"
import type { CompatMode } from "./catalog/types.ts"
import PRESETS from "./catalog/data/spectral-presets.json" with { type: "json" }
import { SPECTRAL_IMPLEMENTATIONS, type SpectralPresetName } from "./implementations.ts"
import { loadNativeImplementations } from "./native.ts"
import { compileNativePreset } from "./native-presets.ts"
import { compileSpectralPreset, linkSpectralPreset, readPresetsData, type SpectralPresetsData } from "./presets.ts"
import { protoapiRulesetFor } from "./protoapi/ruleset.ts"
import type { BuiltinRuleset } from "./types.ts"

/** `fast-lint:protoapi` with buf's defaults (no `buf.yaml`: version v1, `DEFAULT`). */
export const protoapiRuleset: BuiltinRuleset = protoapiRulesetFor(undefined)

/** `fast-lint:protoapi`'s use of a protobuf rule (buf's v1 `DEFAULT` without a `buf.yaml`, D-38); undefined when off. */
export const protoapiDefault = (id: string): PresetUse | undefined => {
  const rule = Object.hasOwn(protoapiRuleset.rules, id) ? protoapiRuleset.rules[id] : undefined
  if (rule === undefined || rule.enabled === false || rule.severity === -1) return undefined
  return {
    preset: "fast-lint:protoapi",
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
    "fast-lint:protoapi": protoapiRuleset,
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
    rulesets = Promise.all([loadCatalog(["api"]), loadNativeImplementations()]).then(([catalog, implementations]) =>
      rulesetsOf((name, base) => compileSpectralPreset(name, base, { catalog, compat, implementations })),
    )
    byCompat.set(compat, rulesets)
  }
  return rulesets
}

const nativePresets = new Map<string, Promise<BuiltinRuleset>>()

/**
 * `fast-lint:recommended` or `fast-lint:all` under a compat mode, compiled once per (name, mode) on first use from the
 * API catalog and the native implementations (both imported then), with the `spectral:*` rules as the implementations
 * of Spectral-only rules (D-56, roadmap C10).
 */
export const loadNativePreset = (name: string, compat: CompatMode = "auto"): Promise<BuiltinRuleset> => {
  const key = `${name}\u0000${compat}`
  let preset = nativePresets.get(key)
  if (preset === undefined) {
    preset = Promise.all([loadCatalog(["api"]), loadNativeImplementations()]).then(([catalog, implementations]) =>
      compileNativePreset(name, { catalog, implementations, builtins: builtinRulesets, compat }),
    )
    nativePresets.set(key, preset)
  }
  return preset
}
