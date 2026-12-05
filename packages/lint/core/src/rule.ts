// `defineRule`: a tree rule as authored (the rule API of `@aspec/lint/rule`, design chapter 16 §16.4).

import type { Options, RuleDefinition } from "./tree-types.ts"

/** A tree rule: returns the definition as given, typed (state from `create`, options from `options.defaults`). */
export const defineRule = <S = undefined, O extends Options = Options>(
  rule: RuleDefinition<S, O>,
): RuleDefinition<S, O> => rule
