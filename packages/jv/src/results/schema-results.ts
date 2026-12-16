// The results of one schema check at a path: the validation errors described as grouped messages (with or without
// the notes of notes.ts), their paths appended to the target path, and a compile issue as one result.

import type { Segment } from "../core/base.ts"
import { describeErrors } from "./grouped-errors.ts"
import { describeArrayItem, describeCombinator, unmatchedCombinators } from "./notes.ts"
import type { CompileIssue, SchemaResult, ValidationError } from "../core/types.ts"

export { rewriteNullable } from "./nullable-message.ts"

const joinPath = (path: readonly Segment[], errorPath: string): Segment[] =>
  errorPath === "" ? [...path] : [...path, ...errorPath.replace(/^\//, "").split("/")]

/**
 * The lint results of validation errors: the errors of one value grouped and described as by `describeErrors`, each
 * description's suggestion joined to its message (`. ` between them), an array item's position and the unmatched
 * branches of a failed `anyOf` or `oneOf` added as notes, and each result's path the target `path` followed by the
 * error's instance path. The same results as `SchemaValidator.results` and `DocumentValidator.results` give for errors.
 *
 * @param errors - The validation errors of `value`.
 * @param path - Where `value` is in its document; every result's path starts with it.
 * @param value - The validated value (read for the suggestions).
 */
export const schemaResults = (
  errors: readonly ValidationError[],
  path: readonly Segment[],
  value: unknown,
): SchemaResult[] => {
  const unmatched = unmatchedCombinators(errors)
  return describeErrors(errors, path, value).map(({ suggestion, error, path: errorPath }) => ({
    message: describeCombinator(
      describeArrayItem(suggestion === undefined ? error : `${error}. ${suggestion}`, errorPath),
      unmatched.get(errorPath),
    ),
    path: joinPath(path, errorPath),
  }))
}

/**
 * The lint results of validation errors without notes: as `schemaResults`, but each message is the description and its
 * suggestion only (no array item position, no unmatched branches).
 *
 * @param errors - The validation errors of `value`.
 * @param path - Where `value` is in its document; every result's path starts with it.
 * @param value - The validated value (read for the suggestions).
 */
export const plainResults = (
  errors: readonly ValidationError[],
  path: readonly Segment[],
  value: unknown,
): SchemaResult[] =>
  describeErrors(errors, path, value).map(({ suggestion, error, path: errorPath }) => ({
    message: suggestion === undefined ? error : `${error}. ${suggestion}`,
    path: joinPath(path, errorPath),
  }))

/** A compile issue as a result at `path`; none for a missing reference when `ignoreMissing`. */
export const issueResults = (issue: CompileIssue, path: readonly Segment[], ignoreMissing: boolean): SchemaResult[] =>
  issue.missing && ignoreMissing ? [] : [{ message: issue.message, path: [...path] }]
