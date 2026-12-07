// spectral-core `assertValidRuleset` for JavaScript ruleset definitions: the same checks, errors, codes and paths,
// without Ajv (the schema is walked by hand; design 02 §2.11).

import { isPlainObject, type JsonObject } from "@api-spec/lint-core"
import { RulesetValidationError, type SourceContext } from "../errors.ts"
import { convertErrors } from "./convert.ts"
import type { Check } from "./report.ts"
import { checkRuleset } from "./ruleset-schema.ts"

const sourceOf = (context: SourceContext | undefined): { source?: string } =>
  context === undefined ? {} : { source: context.source }

/**
 * Throws Spectral's errors for an invalid ruleset definition: a `RulesetValidationError` when it is not an object or
 * has neither `rules`, `extends` nor `overrides`, else an `AggregateError` of `RulesetValidationError`s.
 */
export function assertValidRuleset(ruleset: unknown, context?: SourceContext): asserts ruleset is JsonObject {
  if (!isPlainObject(ruleset))
    throw new RulesetValidationError(
      "invalid-ruleset-definition",
      "Provided ruleset is not an object",
      [],
      sourceOf(context),
    )
  if (!("rules" in ruleset) && !("extends" in ruleset) && !("overrides" in ruleset))
    throw new RulesetValidationError(
      "invalid-ruleset-definition",
      "Ruleset must have rules or extends or overrides defined",
      [],
      { ...sourceOf(context), range: context?.locate([]) },
    )
  const check: Check = { root: ruleset, errors: [] }
  checkRuleset(check, ruleset, "")
  if (check.errors.length > 0) throw new AggregateError(convertErrors(check.errors, context))
}
