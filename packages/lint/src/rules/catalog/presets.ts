// Presets as data over the catalog (design 14 §14.4): each vendor preset is a faithful copy of the vendor's own
// selection, written in its ids and severities (so its settings carry the vendor's profile and display ids, and select
// the vendor's vendor-only cells); `aspec:recommended` and `aspec:all` are native selections by canonical id.

import { AspecLintError } from "../../core/index.ts"
import type { RuleTarget } from "./aliases.ts"
import { targetSetting, targetSettings } from "./cells.ts"
import type {
  Catalog,
  CatalogAlias,
  CatalogRule,
  CellSetting,
  PresetSeverity,
  RedoclyPreset,
  Version,
} from "./types.ts"
import { FAMILY_VERSIONS } from "./versions.ts"

/** Spectral's `extends` modes (also vacuum's, whose rulesets are Spectral rulesets). */
export type PresetMode = "recommended" | "all" | "off"

const REDOCLY: readonly RedoclyPreset[] = ["minimal", "recommended", "recommended-strict", "all", "spec"]

/** Every preset name the catalog compiles. */
export const PRESET_NAMES: readonly string[] = [
  "spectral:oas",
  "spectral:asyncapi",
  "spectral:arazzo",
  ...REDOCLY.map((name) => `redocly:${name}`),
  "vacuum:oas",
  "vacuum:asyncapi",
  "vacuum:arazzo",
  "vacuum:owasp",
  "vacuum:all",
  "aspec:recommended",
  "aspec:all",
  "graphql-eslint:schema-recommended",
  "graphql-eslint:schema-all",
  "graphql-eslint:schema-relay",
]

/** graphql-eslint's schema configs. */
const GRAPHQL_PRESETS = ["schema-recommended", "schema-all", "schema-relay"]

/**
 * The graphql-eslint config a preset name names: `graphql-eslint:<config>`, with the plugin's flat-config name
 * (`graphql-eslint:flat/<config>`) as an alias; undefined for another name.
 */
export const graphqlPresetOf = (name: string): string | undefined => {
  const match = /^graphql-eslint:(?:flat\/)?(.+)$/.exec(name)
  return match?.[1] !== undefined && GRAPHQL_PRESETS.includes(match[1]) ? match[1] : undefined
}

const SPECTRAL_VERSIONS: Readonly<Record<string, readonly Version[]>> = {
  "spectral:oas": FAMILY_VERSIONS.oas,
  "spectral:asyncapi": FAMILY_VERSIONS.aas,
  "spectral:arazzo": FAMILY_VERSIONS.arazzo,
}

/** Every (rule, alias) of one vendor, in catalog order. */
const vendorTargets = (
  catalog: Catalog,
  vendor: CatalogAlias["vendor"],
): { rule: CatalogRule; alias: CatalogAlias }[] =>
  [...catalog.rules.values()].flatMap((rule) =>
    rule.aliases.filter((alias) => alias.vendor === vendor).map((alias) => ({ rule, alias })),
  )

const enabledIn = (mode: PresetMode, recommended: boolean): boolean =>
  mode === "all" || (mode === "recommended" && recommended)

/**
 * The cell settings of a target in a preset, one setting for all its cells; `enabled` false keeps the rule disabled
 * (Spectral keeps the rules a mode leaves out, disabled).
 */
const settingsOf = (
  target: RuleTarget,
  severity: PresetSeverity,
  layer: string,
  {
    enabled = true,
    versions,
    options,
  }: {
    readonly enabled?: boolean
    readonly versions?: readonly Version[]
    readonly options?: Readonly<Record<string, unknown>> | undefined
  } = {},
): CellSetting[] => {
  const setting = targetSetting(target, {
    severity,
    strength: "preset",
    layer,
    ...(options === undefined ? {} : { options }),
  })
  return targetSettings(target, enabled ? setting : { ...setting, enabled: false }, versions)
}

/** The rules of a Spectral ruleset: Spectral aliases with Spectral's defaults (not `invalid-ref`, an engine diagnostic). */
const spectralPreset = (catalog: Catalog, name: string, mode: PresetMode, versions: readonly Version[]) =>
  vendorTargets(catalog, "spectral").flatMap((target) => {
    const defaults = target.alias.spectral
    if (defaults === undefined || !target.alias.versions.some((version) => versions.includes(version))) return []
    return settingsOf(target, defaults.severity, name, { enabled: enabledIn(mode, defaults.recommended), versions })
  })

/** Redocly's presets with the options they set besides the severities (`all`: the mime-type rules' `allowedValues`). */
const redoclyPreset = (catalog: Catalog, preset: RedoclyPreset): CellSetting[] =>
  vendorTargets(catalog, "redocly").flatMap((target) =>
    Object.entries(target.alias.redocly ?? {}).flatMap(([section, row]) => {
      const severity = row[REDOCLY.indexOf(preset)]
      const version = target.alias.versions.find((item) => item === section)
      const options = target.alias.redoclyOptions?.[preset]
      return severity == null || version === undefined
        ? []
        : settingsOf(target, severity, `redocly:${preset}`, { versions: [version], options })
    }),
  )

/** vacuum's preset tags: `oas#recommended`, `owasp`, ...; `vacuum:all` has every rule of every preset. */
const vacuumPreset = (catalog: Catalog, name: string, mode: PresetMode): CellSetting[] => {
  const family = name.slice("vacuum:".length)
  const inPreset = (tags: readonly string[]): boolean =>
    family === "all" || tags.some((tag) => tag === family || tag.startsWith(`${family}#`))
  const enabled = (tags: readonly string[]): boolean =>
    family === "all" || family === "owasp" ? mode !== "off" : tags.includes(`${family}#${mode}`)
  return vendorTargets(catalog, "vacuum").flatMap((target) => {
    const vacuum = target.alias.vacuum
    if (vacuum === undefined || !inPreset(vacuum.presets)) return []
    return settingsOf(target, vacuum.severity, name, { enabled: enabled(vacuum.presets) })
  })
}

/** graphql-eslint's schema configs, faithful copies: its severities and options. */
const graphqlPreset = (catalog: Catalog, config: string): CellSetting[] =>
  vendorTargets(catalog, "graphql-eslint").flatMap((target) => {
    const setting = target.alias.graphqlEslint?.presets[config]
    if (setting === undefined) return []
    const options = setting.options ?? undefined
    return settingsOf(target, setting.severity, `graphql-eslint:${config}`, { options })
  })

/** The native default severity: chapter 15's choice, else the first Spectral alias', else warn. */
const nativeSeverity = (rule: CatalogRule): PresetSeverity =>
  rule.native?.severity ?? rule.aliases.find((alias) => alias.spectral !== undefined)?.spectral?.severity ?? "warn"

/**
 * The options a rule cannot run without (no native default): those of Redocly's `all`, the one vendor preset that
 * enables such rules (`allowedValues: [application/json]` of the mime-type rules, D-86). `aspec:all` sets them.
 */
const requiredOptions = (rule: CatalogRule): Readonly<Record<string, unknown>> | undefined =>
  rule.aliases.find((alias) => alias.redoclyOptions?.all !== undefined)?.redoclyOptions?.all ?? graphqlOptions(rule)

/**
 * The options of graphql-eslint's `schema-all` (else `schema-relay`) for a GraphQL rule: several of its rules check
 * nothing without options (`alphabetize`, `require-description`), so `aspec:all` takes graphql-eslint's.
 */
const graphqlOptions = (rule: CatalogRule): Readonly<Record<string, unknown>> | undefined => {
  const presets = rule.aliases.find((alias) => alias.graphqlEslint !== undefined)?.graphqlEslint?.presets
  return (presets?.["schema-all"] ?? presets?.["schema-relay"])?.options ?? undefined
}

const nativePreset = (catalog: Catalog, name: string, all: boolean): CellSetting[] =>
  [...catalog.rules.values()]
    // API rules: protobuf modules keep `aspec:protoapi` and their `buf.yaml` (D-38)
    .filter((rule) => rule.status === "core" && !rule.versions.includes("proto"))
    .flatMap((rule) =>
      settingsOf({ rule, alias: null }, nativeSeverity(rule), name, {
        enabled: all || rule.native?.recommended === true,
        options: all ? requiredOptions(rule) : undefined,
      }),
    )

/**
 * The cell settings of a preset, marked `preset` (the merge ranks explicit settings above them, D-55). `mode` is the
 * Spectral `extends` mode of `spectral:*` and `vacuum:*` presets (default `recommended`); Redocly and `fast-lint:*`
 * presets ignore it. Throws `AspecLintError("ruleset-invalid")` for an unknown name.
 */
export const presetSettings = (catalog: Catalog, name: string, mode: PresetMode = "recommended"): CellSetting[] => {
  const spectral = SPECTRAL_VERSIONS[name]
  if (spectral !== undefined) return spectralPreset(catalog, name, mode, spectral)
  const redocly = REDOCLY.find((preset) => name === `redocly:${preset}`)
  if (redocly !== undefined) return redoclyPreset(catalog, redocly)
  if (name.startsWith("vacuum:") && PRESET_NAMES.includes(name)) return vacuumPreset(catalog, name, mode)
  if (name === "aspec:recommended" || name === "aspec:all") return nativePreset(catalog, name, name === "aspec:all")
  const graphql = graphqlPresetOf(name)
  if (graphql !== undefined) return graphqlPreset(catalog, graphql)
  throw new AspecLintError("ruleset-invalid", `Unknown preset "${name}" (known: ${PRESET_NAMES.join(", ")})`)
}
