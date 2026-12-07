// Results a document opts out of: inline suppressions (`SuppressionDirective`s from comments, such as buf's
// `// buf:lint:ignore RULE_ID`) and results outside a protobuf module's own files (D-08).

import {
  isPathPrefix,
  type LintResult,
  type ParsedDocument,
  type RuleBase,
  type SuppressionDirective,
} from "@api-spec/lint-core"

/** Decides which rule results of a document are kept. */
export interface ResultFilter {
  /** `inEntry`: the result's path is a path of the entry document (where the directives are written). */
  keep(rule: RuleBase, result: LintResult, inEntry: boolean): boolean
}

const pathMatches = (directive: SuppressionDirective, result: LintResult): boolean =>
  (directive.cascade || directive.path.length === result.path.length) && isPathPrefix(directive.path, result.path)

/**
 * Names a directive can use for a result: the rule, its result code and canonical id (catalog rules), its aliases
 * (buf IDs); a `rule-error` only by that code.
 */
const namesOf = (rule: RuleBase, result: LintResult): readonly string[] =>
  result.code === "rule-error"
    ? ["rule-error"]
    : [rule.name, result.code, ...(rule.canonical === undefined ? [] : [rule.canonical]), ...(rule.aliases ?? [])]

const ruleMatches = (directive: SuppressionDirective, names: readonly string[], error: boolean): boolean =>
  directive.rules.length === 0 ? !error : directive.rules.some((name) => names.includes(name))

const suppressed = (directives: readonly SuppressionDirective[], rule: RuleBase, result: LintResult): boolean => {
  const error = result.code === "rule-error"
  const names = namesOf(rule, result)
  return directives.some((directive) => ruleMatches(directive, names, error) && pathMatches(directive, result))
}

/** The filter of an entry document: its directives apply to results at its paths, own files to rule results. */
export const resultFilter = (entry: ParsedDocument): ResultFilter => {
  const directives = entry.directives ?? []
  return {
    keep: (rule, result, inEntry) => {
      if (result.code !== "rule-error" && entry.isOwnSource?.(result.source) === false) return false
      return directives.length === 0 || !inEntry || !suppressed(directives, rule, result)
    },
  }
}
