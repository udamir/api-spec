// The rule plan of a ruleset for one set of detected formats (design 02 §2.7 point 1): the rules that run on the
// document's family. Cached per ruleset and format set.

import type { Format, FormatFamily, NativeRule, Rule, Ruleset } from "../core/index.ts"
import { familyOf } from "../model/index.ts"
import { overrideSeverity } from "./override.ts"

export type Formats = ReadonlySet<Format> | null

export interface RulePlan {
  readonly family: FormatFamily
  readonly native: readonly NativeRule[]
  /** Some rule reads the resolved tree. */
  readonly needsResolved: boolean
}

/** A rule with `ruleFormats` applies to a document of `formats` (`null` rule formats: every document). */
export const matchesFormat = (ruleFormats: readonly Format[] | null, formats: Formats): boolean => {
  if (ruleFormats === null) return true
  if (formats === null) return false
  return ruleFormats.some((format) => formats.has(format))
}

/**
 * A rule runs when it is enabled and not off, or when a location override names it (its results are then kept only
 * where an override turns it on).
 */
export const isActive = (rule: Rule, ruleset: Ruleset): boolean =>
  (rule.enabled !== false && rule.severity !== -1) ||
  ruleset.locationOverrides.some((override) => overrideSeverity(override.rules, rule) !== undefined)

/** The families whose references are collected, never followed: their documents are never dereferenced. */
export const COLLECTED_REFERENCES: ReadonlySet<FormatFamily> = new Set(["protoapi", "graphapi"])

const nativeApplies = (rule: NativeRule, family: FormatFamily): boolean =>
  rule.families === null || rule.families.includes(family)

const buildPlan = (ruleset: Ruleset, formats: Formats): RulePlan => {
  const family = familyOf(formats ?? new Set())
  const native: NativeRule[] = []
  for (const rule of Object.values(ruleset.rules))
    if (isActive(rule, ruleset) && matchesFormat(rule.formats, formats) && nativeApplies(rule, family))
      native.push(rule)
  const needsResolved = !COLLECTED_REFERENCES.has(family) && native.some((rule) => rule.needs === "resolved")
  return { family, native, needsResolved }
}

const cache = new WeakMap<Ruleset, Map<string, RulePlan>>()

const formatsKey = (ruleset: Ruleset, formats: Formats): string =>
  formats === null ? "null" : [...formats].map((format) => ruleset.formats.indexOf(format)).join(",")

/** The plan of a ruleset for detected formats, built once per ruleset and format set. */
export const planFor = (ruleset: Ruleset, formats: Formats): RulePlan => {
  let plans = cache.get(ruleset)
  if (plans === undefined) cache.set(ruleset, (plans = new Map<string, RulePlan>()))
  const key = formatsKey(ruleset, formats)
  let plan = plans.get(key)
  if (plan === undefined) plans.set(key, (plan = buildPlan(ruleset, formats)))
  return plan
}
