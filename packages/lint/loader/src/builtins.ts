// The built-in rulesets of `@api-spec/lint-rulesets`, imported on first use: a ruleset that extends none of them never
// compiles them nor loads their functions (design 02 §2.11). The document schemas load later still, on the first
// call of the functions that need them.

import type { BuiltinRuleset, protoapiRulesetFor } from "@api-spec/lint-rulesets"

interface RulesetsModule {
  readonly builtinRulesets: Readonly<Record<string, BuiltinRuleset>>
  readonly protoapiRulesetFor: typeof protoapiRulesetFor
}

let loaded: Promise<RulesetsModule> | undefined

/** `@api-spec/lint-rulesets`, imported once. */
export const rulesetsModule = (): Promise<RulesetsModule> => {
  loaded ??= import("@api-spec/lint-rulesets").then(({ builtinRulesets, protoapiRulesetFor }) => ({
    builtinRulesets,
    protoapiRulesetFor,
  }))
  return loaded
}

/** The built-in rulesets by `extends` name. */
export const defaultBuiltins = async (): Promise<Readonly<Record<string, BuiltinRuleset>>> =>
  (await rulesetsModule()).builtinRulesets
