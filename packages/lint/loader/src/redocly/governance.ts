// Redocly's governance merge (Redocly CLI 2.87.0, MIT: `config/utils.ts` `mergeExtends`, `utils/assign-config.ts`):
// rule maps per section, merged in `extends` order. A string severity merges into an object setting of the same rule
// (`assignConfig`); the common `rules` overwrite a version section's value only for the rules that section already
// lists (`assignOnlyExistingConfig`); one spec version reads `{ ...rules, ...<version>Rules }`.

import { isPlainObject } from "@api-spec/lint-core"
import type { Version } from "@api-spec/lint-rulesets"

/** A rule's value: a severity (`error`, `warn`, `off`) or `{ severity?, message?, ...options }`. */
export type RuleValue = string | Readonly<Record<string, unknown>>

export type RulesMap = Record<string, RuleValue>

/** Redocly's version sections fast-lint lints, by catalog version. */
export const VERSION_SECTIONS = {
  oas2: "oas2Rules",
  oas3_0: "oas3_0Rules",
  oas3_1: "oas3_1Rules",
  oas3_2: "oas3_2Rules",
  async2: "async2Rules",
  async3: "async3Rules",
  arazzo1: "arazzo1Rules",
} as const satisfies Record<Exclude<Version, "proto" | "graphapi">, string>

export type LintedVersion = keyof typeof VERSION_SECTIONS

/**
 * Every rule section Redocly merges. `arazzo1_1Rules` is read into fast-lint's `arazzo1` version (Arazzo 1.0 and 1.1,
 * D-110); the last three are formats fast-lint does not lint, read and kept.
 */
export const SECTIONS = [
  "rules",
  ...Object.values(VERSION_SECTIONS),
  "arazzo1_1Rules",
  "overlay1Rules",
  "openrpc1Rules",
  "graphqlRules",
] as const

export type SectionName = (typeof SECTIONS)[number]

export type Governance = Partial<Record<SectionName, RulesMap>>

export const LINTED_VERSIONS: readonly LintedVersion[] = Object.keys(VERSION_SECTIONS).filter(
  (version): version is LintedVersion => Object.hasOwn(VERSION_SECTIONS, version),
)

const merged = (target: RuleValue | undefined, value: RuleValue): RuleValue =>
  isPlainObject(target) && typeof value === "string" ? { ...target, severity: value } : value

/** `assignConfig`: every rule of `source` set on `target`. */
const assign = (target: RulesMap, source: RulesMap | undefined): void => {
  for (const [rule, value] of Object.entries(source ?? {})) target[rule] = merged(target[rule], value)
}

/** `assignOnlyExistingConfig`: only the rules `target` already has. */
const assignExisting = (target: RulesMap, source: RulesMap | undefined): void => {
  for (const [rule, value] of Object.entries(source ?? {}))
    if (Object.hasOwn(target, rule)) target[rule] = merged(target[rule], value)
}

const empty = (): Required<Governance> => ({
  rules: {},
  oas2Rules: {},
  oas3_0Rules: {},
  oas3_1Rules: {},
  oas3_2Rules: {},
  async2Rules: {},
  async3Rules: {},
  arazzo1Rules: {},
  arazzo1_1Rules: {},
  overlay1Rules: {},
  openrpc1Rules: {},
  graphqlRules: {},
})

/** `mergeExtends` over the rule sections: later configurations win. */
export const mergeExtends = (list: readonly Governance[]): Required<Governance> => {
  const result = empty()
  for (const config of list) {
    assign(result.rules, config.rules)
    for (const section of SECTIONS.slice(1)) {
      assign(result[section], config[section])
      assignExisting(result[section], config.rules)
    }
  }
  return result
}

/**
 * The sections one version reads, later ones winning: fast-lint's `arazzo1` lints Arazzo 1.0 and 1.1 documents, so it
 * reads both of Redocly's Arazzo sections, `arazzo1_1Rules` (the current version) over `arazzo1Rules` (D-110).
 */
const versionSections = (version: LintedVersion): readonly SectionName[] =>
  version === "arazzo1" ? ["rules", "arazzo1Rules", "arazzo1_1Rules"] : ["rules", VERSION_SECTIONS[version]]

/** The settings of one version: `{ ...rules, ...<version>Rules }`. */
export const rulesFor = (governance: Governance, version: LintedVersion): RulesMap => {
  const settings: RulesMap = {}
  for (const section of versionSections(version)) Object.assign(settings, governance[section])
  return settings
}

/** True when the configuration names `rule` for `version` itself (in `rules` or the version's section). */
export const names = (governance: Governance, version: LintedVersion, rule: string): boolean =>
  versionSections(version).some((section) => Object.hasOwn(governance[section] ?? {}, rule))

/** The rule sections of a raw configuration object (anything else is left out). */
export const sectionsOf = (node: Readonly<Record<string, unknown>>): Governance => {
  const governance: Governance = {}
  for (const section of SECTIONS) {
    const value = node[section]
    if (isPlainObject(value)) governance[section] = { ...rulesOf(value) }
  }
  return governance
}

const rulesOf = (value: Readonly<Record<string, unknown>>): RulesMap =>
  Object.fromEntries(
    Object.entries(value).flatMap(([rule, setting]): [string, RuleValue][] =>
      typeof setting === "string" || isPlainObject(setting) ? [[rule, setting]] : [],
    ),
  )
