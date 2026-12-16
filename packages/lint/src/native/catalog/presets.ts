// The presets of the native catalog (`aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`) and their
// compilation to the ruleset IR. `spec`: every `spec` and `refs` rule (is
// the document valid); `recommended`: the rules marked recommended; `all`: every rule; `security`: the security pack.
// Rules of a pack run only in the pack's preset. Each rule compiles to a native rule of the IR that runs its tree rule;
// its severity is an error for the specification, references and security, a warning otherwise, and a configuration
// may change it and the rule's options by id (`withOptions`). Rules outside the presets compile by id (a setting that
// names them, a caller's selection).

import { SEVERITY, type NativeRule, type Options, type Ruleset, type Severity } from "../../core/index.ts"
import { defaultSeverity, toRuleDefinition } from "./define.ts"
import { FAMILIES, formatsOf } from "./families.ts"
import { resolveOptions } from "./options.ts"
import type { NativeCatalog } from "./registry.ts"
import type { NativeRuleSpec } from "./types.ts"

/** The presets, as their names follow the prefix. */
export const PRESET_NAMES = ["spec", "recommended", "all", "security"] as const

export type PresetName = (typeof PRESET_NAMES)[number]

/** The namespace of the presets. */
export const PRESET_PREFIX = "aspec:"

/** The preset a name such as `aspec:recommended` names; undefined for any other name. */
export const presetOf = (name: string): PresetName | undefined => {
  if (!name.startsWith(PRESET_PREFIX)) return undefined
  const rest = name.slice(PRESET_PREFIX.length)
  return PRESET_NAMES.find((preset) => preset === rest)
}

const IN_PRESET: Readonly<Record<PresetName, (spec: NativeRuleSpec) => boolean>> = {
  spec: (spec) => spec.pack === undefined && (spec.category === "spec" || spec.category === "refs"),
  recommended: (spec) => spec.pack === undefined && spec.recommended,
  all: (spec) => spec.pack === undefined,
  security: (spec) => spec.pack === "security",
}

/** The presets a rule is part of, in the order of `PRESET_NAMES`. */
export const presetsOf = (spec: NativeRuleSpec): PresetName[] => PRESET_NAMES.filter((name) => IN_PRESET[name](spec))

/** A rule of a compiled preset: a native rule that runs a catalog rule, configurable by its options. */
export interface PresetRule extends NativeRule {
  /** The rule with the configuration's options over the declared defaults; throws `ruleset-invalid` for bad options. */
  readonly withOptions: (options: unknown) => PresetRule
}

/** The IR rule of a spec under a rule name, with its options, at a severity (default: the spec's). */
const presetRule = (
  spec: NativeRuleSpec,
  name: string,
  options: Options,
  severity: Severity = defaultSeverity(spec),
): PresetRule => {
  const tree = toRuleDefinition(spec, severity)
  return {
    type: "native",
    name,
    code: spec.id,
    description: spec.summary,
    message: null,
    severity: SEVERITY[severity],
    recommended: true,
    formats: formatsOf(spec.families),
    documentationUrl: null,
    on: [],
    needs: "raw",
    options,
    families: null,
    route: "tree",
    tree,
    ...(spec.load === undefined ? {} : { load: spec.load }),
    ...(spec.reportsUnresolvedReferences === true ? { reportsUnresolvedReferences: true } : {}),
    withOptions: (given) => presetRule(spec, name, resolveOptions(spec.id, spec.options, given), severity),
  }
}

/** The rule names of the specs: the id, then `<id>#2`, `<id>#3` for the further specs of an id. */
const named = (specs: readonly NativeRuleSpec[]): (readonly [string, NativeRuleSpec])[] => {
  const seen = new Map<string, number>()
  return specs.map((spec) => {
    const count = (seen.get(spec.id) ?? 0) + 1
    seen.set(spec.id, count)
    return [count === 1 ? spec.id : `${spec.id}#${count}`, spec] as const
  })
}

/** The rules of the specs with their default options, at their default severities or at `severity`. */
const rulesOf = (specs: readonly NativeRuleSpec[], severity?: Severity): Record<string, PresetRule> => {
  const rules: Record<string, PresetRule> = {}
  for (const [name, spec] of named(specs))
    rules[name] = presetRule(
      spec,
      name,
      resolveOptions(spec.id, spec.options, undefined),
      severity ?? defaultSeverity(spec),
    )
  return rules
}

/**
 * The rules of the catalog with the given ids (every spec of each id, named as a preset names them), at their default
 * severities or at `severity`; an id the catalog does not have is left out.
 */
export const compileRules = (
  catalog: NativeCatalog,
  ids: readonly string[],
  severity?: Severity,
): Record<string, PresetRule> =>
  rulesOf(
    catalog.specs.filter((spec) => ids.includes(spec.id)),
    severity,
  )

/** A ruleset of rules (its formats are those of every family of the catalog). */
const rulesetOf = (rules: Readonly<Record<string, PresetRule>>): Ruleset => ({
  rules,
  formats: formatsOf(FAMILIES),
  parserOptions: { duplicateKeys: SEVERITY.error },
  locationOverrides: [],
})

/**
 * The ruleset of the rules of the catalog with the given ids, every one at `severity` (default: its own); an id the
 * catalog does not have is left out.
 */
export const compileSelection = (catalog: NativeCatalog, ids: readonly string[], severity?: Severity): Ruleset =>
  rulesetOf(compileRules(catalog, ids, severity))

/**
 * The ruleset of a preset: its rules with their default severities and options. Its formats are those of every family
 * of the catalog, so a document of any of them is recognized even when no rule of the preset runs on it.
 */
export const compilePreset = (catalog: NativeCatalog, preset: PresetName): Ruleset =>
  rulesetOf(rulesOf(catalog.specs.filter(IN_PRESET[preset])))
