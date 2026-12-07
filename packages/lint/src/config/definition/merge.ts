// spectral-core's mergers (ruleset/mergers/rules.ts, rulesets.ts): a rule entry applied to the rule it extends, and
// two ruleset definitions merged (the overrides of a source applied to the ruleset).

import { members } from "../values.ts"
import { RuleState, spectralSeverity, type RuleOwner } from "./rule.ts"

type Definition = Record<string, unknown>

const existing = (rule: RuleState | undefined, name: string): RuleState => {
  if (rule === undefined) throw new ReferenceError(`Cannot extend non-existing rule: "${name}"`)
  return rule
}

/**
 * spectral-core `mergeRule`: `true`/`false` enable or disable the rule, a severity sets it (and enables the rule unless
 * `off`), an object is merged into the existing rule (enabling it) or defines a new one.
 */
export const mergeRule = (rule: RuleState | undefined, name: string, entry: unknown, ruleset: RuleOwner): RuleState => {
  if (typeof entry === "boolean") {
    const target = existing(rule, name)
    target.enabled = entry
    return target
  }
  if (typeof entry === "string" || typeof entry === "number") {
    const target = existing(rule, name)
    target.severity = spectralSeverity(entry)
    target.enabled = entry !== "off"
    return target
  }
  // validated: anything else is a rule object with `given` and `then`
  const definition = members(entry)
  if (rule === undefined) return RuleState.fromDefinition(name, definition, ruleset)
  rule.aliasSource = ruleset
  rule.assign(definition)
  return rule
}

/** An `extends` value as a list of extensions (a ruleset, or a tuple of a ruleset and a mode). */
export const extensionsOf = (value: unknown): unknown[] => (Array.isArray(value) ? [...(value as unknown[])] : [value])

const hasRules = (value: Definition): boolean => "rules" in value

/**
 * spectral-core `mergeRulesets`: `right` over `left`. Extends are concatenated without the extensions `right`
 * repeats, aliases merged; for overrides the rules are merged, otherwise `left` becomes an extension of the result.
 */
export const mergeRulesets = (left: Definition, right: Definition, isOverride: boolean): Definition => {
  const ruleset: Definition = { ...left, ...right }
  // spectral-core filters the extensions `right` repeats out of the same list, which leaves it unchanged
  if ("extends" in ruleset) ruleset["extends"] = extensionsOf(ruleset["extends"])
  if ("aliases" in left && "aliases" in right)
    ruleset["aliases"] = { ...asSpreadable(left["aliases"]), ...asSpreadable(right["aliases"]) }
  if (!hasRules(left) || !hasRules(right)) return ruleset
  if (isOverride) {
    ruleset["rules"] = { ...asSpreadable(left["rules"]), ...asSpreadable(right["rules"]) }
    return ruleset
  }
  ruleset["extends"] = "extends" in ruleset ? [...extensionsOf(ruleset["extends"]), left] : left
  return ruleset
}

/** Validated `aliases` and `rules` are objects. */
const asSpreadable = members
