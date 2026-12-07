// Location overrides name rules by their IR name or by their result code: a catalog rule's display id names every IR
// rule of that id (`x`, `x#2`, …), so an override written with the id a configuration uses reaches all of them.

import type { RuleBase, SeverityOrOff } from "@api-spec/lint-core"

/** The severity a location override's rules give a rule: by its IR name, else by its result code. */
export const overrideSeverity = (
  rules: Readonly<Record<string, SeverityOrOff>>,
  rule: RuleBase,
): SeverityOrOff | undefined => {
  if (Object.hasOwn(rules, rule.name)) return rules[rule.name]
  return rule.code !== undefined && Object.hasOwn(rules, rule.code) ? rules[rule.code] : undefined
}
