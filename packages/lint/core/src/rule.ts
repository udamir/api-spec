// `defineRule`: a tree rule as authored (the rule API of `@api-spec/lint/rule`, design chapter 16 §16.4).

import { warnDeprecatedFields } from "./deprecation.ts"
import type { Options, RuleDefinition } from "./tree-types.ts"

/**
 * A tree rule: returns the definition as given, typed (state from `create`, options from `options.defaults`). A rule
 * that uses a deprecated field gets one `DeprecationWarning` naming it when its module loads.
 */
export const defineRule = <S = undefined, O extends Options = Options>(
  rule: RuleDefinition<S, O>,
): RuleDefinition<S, O> => {
  warnDeprecatedFields(rule)
  return rule
}
