// Rule members that are not Spectral's, removed before validation: Azure's rulesets carry `rpcGuidelineCode`,
// `stagingOnly` and others on their rules and delete them before Spectral sees the rulesets
// (azure-openapi-validator `deleteRulesPropertiesInPayloadNotValidForSpectralRules`). The definitions are copied, the
// modules' own objects are left as they are.

import { isObject, isPlainObject, objectFromEntries } from "@api-spec/lint-core"

type Copies = Map<object, unknown>

const stripRule = (rule: unknown, names: ReadonlySet<string>): unknown =>
  isObject(rule) ? objectFromEntries(Object.entries(rule).filter(([key]) => !names.has(key))) : rule

const stripRules = (rules: unknown, names: ReadonlySet<string>): unknown =>
  isObject(rules)
    ? objectFromEntries(Object.entries(rules).map(([name, rule]) => [name, stripRule(rule, names)]))
    : rules

const stripExtension = (extension: unknown, names: ReadonlySet<string>, copies: Copies): unknown =>
  Array.isArray(extension)
    ? [strip(extension[0], names, copies), ...(extension.slice(1) as unknown[])]
    : strip(extension, names, copies)

const strip = (definition: unknown, names: ReadonlySet<string>, copies: Copies): unknown => {
  if (!isPlainObject(definition)) return definition
  const existing = copies.get(definition)
  if (existing !== undefined) return existing
  const copy: Record<string, unknown> = { ...definition }
  copies.set(definition, copy)
  if ("rules" in definition) copy["rules"] = stripRules(definition["rules"], names)
  const extended = definition["extends"]
  if (extended !== undefined)
    copy["extends"] = Array.isArray(extended)
      ? extended.map((item: unknown) => stripExtension(item, names, copies))
      : strip(extended, names, copies)
  return copy
}

/** A copy of `definition` and of the definitions it extends, without the rule members `names`. */
export const withoutRuleProperties = (definition: unknown, names: readonly string[]): unknown =>
  strip(definition, new Set(names), new Map())
