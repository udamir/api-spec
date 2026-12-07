// The vacuum ruleset front end (design 15 §15.9, 14 §14.5; DECISIONS D-58): a vacuum ruleset read as vacuum 0.43.0
// builds it (`extends` of its built-in sets and of ruleset files, then each rule definition: a severity, `off`, a
// boolean or a rule object), compiled to a layer of catalog cells by vacuum's ids, which run the native rules with
// vacuum's pins and fast-lint's messages (no vacuum profile, D-54), plus its own rules compiled as Spectral rules.
// Loaded through `import()`, never at startup.

import type { Format, Rule, Ruleset, SeverityOrOff } from "@api-spec/lint-core"
import { aas2, aas3, arazzo1, oas2, oas3 } from "@api-spec/lint-model"
import {
  resolveRuleId,
  targetSetting,
  targetSettings,
  type Catalog,
  type CellSetting,
  type CompatMode,
  type ImplementationProvider,
  type RuleTarget,
} from "@api-spec/lint-rulesets"
import type { LoaderIO } from "../io.ts"
import { LayeredRuleset } from "../layers/loaded.ts"
import type { Layer, LayerView } from "../layers/types.ts"
import { externalRules, extendedRules, findBuiltin, type VacuumSeverity } from "./builtins.ts"
import { compileCustomRules } from "./custom.ts"
import { readVacuumRuleset, type VacuumRuleset } from "./read.ts"

export { extendsMapOf, mergeDefinition, readVacuumRuleset, type VacuumRuleset } from "./read.ts"

/** A built-in rule's setting: its severity (`off` when the ruleset removes it), written in `rules` or extended. */
export interface BuiltinSetting {
  readonly severity: VacuumSeverity | "off"
  readonly explicit: boolean
}

const SEVERITIES: readonly VacuumSeverity[] = ["error", "warn", "info", "hint"]

/** A vacuum severity written as a rule definition. */
const severityNamed = (value: unknown): VacuumSeverity | undefined => SEVERITIES.find((name) => name === value)

/** The rule set vacuum builds: built-in rules by id, the names of rule objects, and notes. */
export interface Built {
  readonly builtins: Map<string, BuiltinSetting>
  readonly custom: Map<string, unknown>
  readonly notes: string[]
}

/** The default severity of a built-in rule: in the set built so far, else any built-in vacuum can enable by id. */
const knownSeverity = (
  catalog: Catalog,
  ruleset: VacuumRuleset,
  built: Built,
  name: string,
): VacuumSeverity | undefined => {
  const current = built.builtins.get(name)?.severity
  return current === undefined || current === "off" ? findBuiltin(catalog, name, ruleset.extends) : current
}

/** vacuum's handling of one rule definition (`GenerateRuleSetFromSuppliedRuleSet`). */
const apply = (catalog: Catalog, ruleset: VacuumRuleset, built: Built, [name, value]: [string, unknown]): void => {
  if (typeof value === "object" && value !== null) {
    built.custom.set(name, value)
    built.builtins.delete(name)
    return
  }
  const off = value === false || value === "off"
  const named = severityNamed(value)
  // other values (strings that are no severity) change nothing in vacuum
  if (!off && value !== true && named === undefined) return
  const known = knownSeverity(catalog, ruleset, built, name)
  if (known === undefined) built.notes.push(`unknown vacuum rule "${name}" (ignored, as vacuum does)`)
  else built.builtins.set(name, { severity: off ? "off" : (named ?? known), explicit: true })
}

/**
 * The rule set of a vacuum ruleset as vacuum builds it: its `extends`, the extended files' built-in sets, then its rule
 * definitions (built-in rules by vacuum id, `off` where the ruleset removes one; rule objects by name).
 */
export const buildVacuumRules = (catalog: Catalog, ruleset: VacuumRuleset): Built => {
  const builtins = new Map<string, BuiltinSetting>()
  const add = (set: ReadonlyMap<string, VacuumSeverity>): void =>
    set.forEach((severity, id) => builtins.set(id, { severity, explicit: false }))
  add(extendedRules(catalog, ruleset.extends))
  for (const external of ruleset.external) add(externalRules(catalog, external))
  const built: Built = { builtins, custom: new Map(), notes: [...ruleset.notes] }
  for (const entry of ruleset.rules) apply(catalog, ruleset, built, entry)
  return built
}

/** The catalog rules a vacuum id names. */
const targetsOf = (catalog: Catalog, id: string): readonly RuleTarget[] => {
  const resolution = resolveRuleId(catalog, "vacuum", id)
  /* v8 ignore next -- built-in ids come from vacuum's alias table, rule objects are checked before */
  if (resolution === undefined) return []
  return resolution.targets
}

/** The cell settings of one vacuum id at a severity. */
const cellsOf = (catalog: Catalog, id: string, setting: BuiltinSetting, layer: string): CellSetting[] =>
  targetsOf(catalog, id).flatMap((target) =>
    targetSettings(
      target,
      targetSetting(target, { severity: setting.severity, strength: setting.explicit ? "explicit" : "preset", layer }),
    ),
  )

/** The layer view of a vacuum ruleset. */
const vacuumView = (catalog: Catalog, ruleset: VacuumRuleset, built: Built): { view: LayerView; notes: string[] } => {
  const custom = compileCustomRules(ruleset.file, built.custom, ruleset)
  const cells: CellSetting[] = []
  for (const [id, setting] of built.builtins) cells.push(...cellsOf(catalog, id, setting, ruleset.file))
  const customNames: string[] = []
  for (const [name, rule] of Object.entries(custom.rules)) {
    const replaced =
      resolveRuleId(catalog, "vacuum", name) === undefined
        ? []
        : cellsOf(catalog, name, { severity: severityOf(rule), explicit: true }, ruleset.file)
    if (replaced.length === 0) customNames.push(name)
    cells.push(...replaced)
  }
  const view: LayerView = {
    key: "vacuum",
    cells,
    rules: custom.rules,
    custom: customNames,
    formats: [...new Set([...VACUUM_FORMATS, ...custom.formats])],
    locationOverrides: [],
  }
  return { view, notes: [...built.notes, ...custom.notes] }
}

/**
 * The API formats a vacuum ruleset knows: documents vacuum's rules do not lint (AsyncAPI 2) get no result, as from
 * vacuum, rather than an "unrecognized format" one.
 */
const VACUUM_FORMATS: readonly Format[] = [oas2, oas3, aas2, aas3, arazzo1]

const NAMES: Readonly<Record<SeverityOrOff, VacuumSeverity | "off">> = {
  [-1]: "off",
  0: "error",
  1: "warn",
  2: "info",
  3: "hint",
}

/** A compiled rule's severity as vacuum names it (a rule object of a ruleset has no `extends` mode to disable it). */
const severityOf = (rule: Rule): VacuumSeverity | "off" => NAMES[rule.severity]

/** The layer of a vacuum ruleset. */
export const vacuumLayer = (catalog: Catalog, ruleset: VacuumRuleset): Layer => {
  const { view, notes } = vacuumView(catalog, ruleset, buildVacuumRules(catalog, ruleset))
  return { file: ruleset.file, dialect: "vacuum", files: ruleset.files, notes, scoped: false, view: () => view }
}

export interface VacuumLoadOptions {
  readonly io: LoaderIO
  readonly catalog: Catalog
  readonly allowRemote?: boolean | readonly string[]
}

/** Reads a vacuum ruleset into its layer. */
export const loadVacuumLayer = async (file: string, options: VacuumLoadOptions): Promise<Layer> =>
  vacuumLayer(
    options.catalog,
    await readVacuumRuleset(file, {
      io: options.io,
      ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
    }),
  )

/** Loads a vacuum ruleset as a ruleset (one layer). */
export const loadVacuumConfig = async (
  file: string,
  options: VacuumLoadOptions & {
    readonly builtins: Readonly<Record<string, Ruleset>>
    readonly implementations: readonly ImplementationProvider[]
    readonly compat?: CompatMode | undefined
  },
): Promise<LayeredRuleset> =>
  new LayeredRuleset({
    catalog: options.catalog,
    layers: [await loadVacuumLayer(file, options)],
    ordered: true,
    builtins: options.builtins,
    implementations: options.implementations,
    source: file,
    compat: options.compat,
  })
