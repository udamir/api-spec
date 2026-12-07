// spectral-rulesets' `arazzoCriterionValidation`: a Criterion Object needs a non-empty `condition`, a `context` when
// it has a `type`, `type` and `version` in a Criterion Expression Type Object, a valid regular expression for
// `type: regex`, and a valid runtime expression as `context`.

import type { FunctionResult, JsonPath } from "../../../core/index.ts"
import { member, show, truthy } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

const isMissingCondition = (condition: unknown): boolean =>
  !truthy(condition) || typeof condition !== "string" || condition.trim() === ""

/** `new RegExp(condition)` throws (JavaScript converts a non-string condition to a string first). */
const isInvalidRegex = (condition: unknown): boolean => {
  try {
    // oxlint-disable-next-line no-new -- compiling is the check
    new RegExp(condition === undefined ? "" : show(condition))
    return false
  } catch {
    return true
  }
}

/** `const { type, version } = criterion.type`: a TypeError for `null`. */
const isIncompleteExpressionType = (type: unknown): boolean =>
  !truthy(member(type, "type")) || !truthy(member(type, "version"))

const typeMessages = (criterion: unknown, path: JsonPath): FunctionResult[] => {
  const type = member(criterion, "type")
  const results: FunctionResult[] = []
  if (type !== undefined && type !== null && member(criterion, "context") == null)
    results.push({
      message: `A "context" must be specified for a Criterion Object with type "${show(type)}".`,
      path: [...path, "context"],
    })
  if (typeof type === "object" && isIncompleteExpressionType(type))
    results.push({
      message: `"type" and "version" must be specified in the Criterion Expression Type Object.`,
      path: [...path, "type"],
    })
  if (type === "regex" && isInvalidRegex(member(criterion, "condition")))
    results.push({ message: `"condition" contains an invalid regex pattern.`, path: [...path, "condition"] })
  return results
}

/** spectral-rulesets' `arazzoCriterionValidation(criterion, contextPath, arazzoSpec)`. */
export const arazzoCriterionValidation = (criterion: unknown, path: JsonPath, spec: unknown): FunctionResult[] => {
  const results: FunctionResult[] = []
  if (isMissingCondition(member(criterion, "condition")))
    results.push({ message: `Missing or invalid "condition" in Criterion Object.`, path: [...path, "condition"] })
  results.push(...typeMessages(criterion, path))
  const context = member(criterion, "context")
  if (context != null && !arazzoRuntimeExpressionValidation(context, spec))
    results.push({ message: `"context" contains an invalid runtime expression.`, path: [...path, "context"] })
  return results
}
