// vacuum 0.43.0's built-in rule sets (`rulesets/rulesets.go`) over the catalog's vacuum aliases, and its `extends`
// semantics (`GenerateRuleSetFromSuppliedRuleSet`): each recognised entry replaces the rule set built so far, in
// vacuum's order of checks, except the OWASP rules, which are added; `spectral:*` names mean vacuum's own rules. A
// faithful copy (owner decision 2026-12-04): `extends: vacuum:owasp` without a mode adds nothing, as in vacuum.

import { aliasTable, type Catalog } from "@api-spec/lint-rulesets"

/** vacuum's severities. */
export type VacuumSeverity = "error" | "warn" | "info" | "hint"

/** The built-in rules a ruleset starts from: vacuum id → vacuum's default severity. */
export type BuiltinSet = Map<string, VacuumSeverity>

/** vacuum's `extends` normalised (`GetExtendsValue`): name → mode (a bare name maps to itself). */
export type ExtendsMap = ReadonlyMap<string, string>

/** The vacuum ids of the catalog with their defaults and the preset tags that contain them. */
interface VacuumRule {
  readonly id: string
  readonly severity: VacuumSeverity
  readonly presets: readonly string[]
}

const rulesOf = (catalog: Catalog): VacuumRule[] =>
  [...aliasTable(catalog, "vacuum").entries()].flatMap(([id, refs]) => {
    const defaults = refs.map((ref) => ref.alias.vacuum).find((item) => item !== undefined)
    return defaults === undefined ? [] : [{ id, severity: defaults.severity, presets: defaults.presets }]
  })

const cache = new WeakMap<Catalog, VacuumRule[]>()

/** The rules of one vacuum preset tag (`oas#recommended`, `owasp`, ...). */
export const presetRules = (catalog: Catalog, tag: string): BuiltinSet => {
  let rules = cache.get(catalog)
  if (rules === undefined) cache.set(catalog, (rules = rulesOf(catalog)))
  return new Map(rules.filter((rule) => rule.presets.includes(tag)).map((rule) => [rule.id, rule.severity]))
}

/** Every built-in rule vacuum can enable by id (`findBuiltInRule`): OWASP rules only when an OWASP set is extended. */
export const findBuiltin = (catalog: Catalog, id: string, extendsMap: ExtendsMap): VacuumSeverity | undefined => {
  for (const tag of ["oas#all", "asyncapi#all", "arazzo#all"]) {
    const found = presetRules(catalog, tag).get(id)
    if (found !== undefined) return found
  }
  const owasp = ["vacuum:all", "vacuum:owasp", "spectral:owasp"].some((name) =>
    ["off", "all", "recommended", "vacuum:all"].includes(extendsMap.get(name) ?? ""),
  )
  return owasp ? presetRules(catalog, "owasp").get(id) : undefined
}

const is = (extendsMap: ExtendsMap, name: string, ...modes: string[]): boolean =>
  modes.includes(extendsMap.get(name) ?? "")

/** One step of vacuum's sequence: when `test` holds, the set is replaced by `build()`. */
type Step = readonly [
  test: (extendsMap: ExtendsMap) => boolean,
  build: (catalog: Catalog, extendsMap: ExtendsMap) => BuiltinSet,
]

const preset = (tag: string) => (catalog: Catalog) => presetRules(catalog, tag)
/** An empty set: vacuum's `off`, and its JSON Schema sets (standalone JSON Schema documents are not linted). */
const NONE = (): BuiltinSet => new Map()

const ARAZZO_NAMES = ["vacuum:arazzo", "arazzo-recommended", "spectral:arazzo"]

/** The last Arazzo name's mode (vacuum loops over the names, each replacing the set). */
const arazzoMode = (extendsMap: ExtendsMap): string | undefined =>
  ARAZZO_NAMES.map((name) => extendsMap.get(name)).findLast((mode) => mode !== undefined)

const arazzoSet = (catalog: Catalog, extendsMap: ExtendsMap): BuiltinSet => {
  const mode = arazzoMode(extendsMap)
  if (mode === "off") return NONE()
  return presetRules(catalog, mode === "all" ? "arazzo#all" : "arazzo#recommended")
}

const JSON_SCHEMA = "vacuum:json-schema"

/** vacuum's checks in its order (later ones win), before the OWASP additions. */
const STEPS: readonly Step[] = [
  [(e) => is(e, "vacuum:oas", "recommended", "vacuum:oas"), preset("oas#recommended")],
  [(e) => is(e, JSON_SCHEMA, "recommended", JSON_SCHEMA, "json-schema-recommended"), NONE],
  [
    (e) =>
      is(e, "vacuum:asyncapi", "recommended", "vacuum:asyncapi", "asyncapi-recommended") ||
      is(e, "asyncapi-recommended", "asyncapi-recommended") ||
      is(e, "spectral:asyncapi", "recommended", "spectral:asyncapi"),
    preset("asyncapi#recommended"),
  ],
  [(e) => is(e, "spectral:oas", "recommended", "spectral:oas"), preset("oas#recommended")],
  [(e) => arazzoMode(e) !== undefined, arazzoSet],
  [(e) => is(e, "spectral:oas", "all") || is(e, "vacuum:oas", "all"), preset("oas#all")],
  [(e) => is(e, JSON_SCHEMA, "all"), NONE],
  [(e) => is(e, "vacuum:asyncapi", "all") || is(e, "spectral:asyncapi", "all"), preset("asyncapi#all")],
  [
    (e) => is(e, "vacuum:all", "all", "vacuum:all"),
    (catalog) => new Map([...presetRules(catalog, "oas#all"), ...presetRules(catalog, "owasp")]),
  ],
  [(e) => is(e, "vacuum:all", "off"), NONE],
  [(e) => is(e, "spectral:oas", "off") || is(e, "vacuum:oas", "off"), NONE],
  [(e) => is(e, JSON_SCHEMA, "off"), NONE],
  [(e) => is(e, "vacuum:asyncapi", "off") || is(e, "spectral:asyncapi", "off"), NONE],
]

/** The built-in rules a ruleset's `extends` gives (without its own rules), as vacuum builds them. */
export const extendedRules = (catalog: Catalog, extendsMap: ExtendsMap): BuiltinSet => {
  let rules: BuiltinSet = new Map()
  for (const [test, build] of STEPS) if (test(extendsMap)) rules = build(catalog, extendsMap)
  const owasp = ["spectral:owasp", "vacuum:owasp"].some((name) => is(extendsMap, name, "all", "recommended"))
  if (owasp) for (const [id, severity] of presetRules(catalog, "owasp")) rules.set(id, severity)
  return rules
}

/** The built-in rules an extended ruleset file adds (`sniffExternalRules`): vacuum's OpenAPI and Arazzo sets. */
export const externalRules = (catalog: Catalog, extendsMap: ExtendsMap): BuiltinSet => {
  const rules: BuiltinSet = new Map()
  const add = (set: BuiltinSet): void => set.forEach((severity, id) => rules.set(id, severity))
  if (arazzoMode(extendsMap) !== undefined) add(arazzoSet(catalog, extendsMap))
  if (
    is(extendsMap, "spectral:oas", "recommended", "spectral:oas") ||
    is(extendsMap, "vacuum:oas", "recommended", "vacuum:oas")
  )
    add(presetRules(catalog, "oas#recommended"))
  if (is(extendsMap, "spectral:oas", "all") || is(extendsMap, "vacuum:oas", "all")) add(presetRules(catalog, "oas#all"))
  return rules
}

/** The names `extends` uses for vacuum's built-in rule sets (other entries are ruleset files or URLs). */
export const BUILTIN_NAMES: ReadonlySet<string> = new Set([
  "vacuum:oas",
  "vacuum:asyncapi",
  "asyncapi-recommended",
  "vacuum:json-schema",
  "json-schema-recommended",
  "spectral:oas",
  "spectral:asyncapi",
  "spectral:owasp",
  "vacuum:owasp",
  "vacuum:all",
  "vacuum:arazzo",
  "arazzo-recommended",
  "spectral:arazzo",
])
