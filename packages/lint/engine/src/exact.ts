// Exact-pointer suppressions (design 13 F8): an ignore-file entry suppresses the results of its rules at exactly its
// source and path (with the missing member kept, F1), not below it as location overrides and cascading directives do.

import type { ExactSuppression, JsonPath, LintResult, Rule } from "@fast-lint/core"

/** Counts and applies the exact suppressions of a run. */
export interface ExactFilter {
  /** True when an entry suppresses the result; `rule` is undefined for diagnostics (parser, `invalid-ref`, ...). */
  suppresses(rule: Rule | undefined, result: LintResult): boolean
  /** Results suppressed so far. */
  readonly count: number
}

const keyOf = (source: string | undefined, path: JsonPath): string => JSON.stringify([source ?? null, path.map(String)])

/**
 * Names an entry can use: a diagnostic's code; a rule's name, result code, canonical id and aliases; a `rule-error`
 * only by that code. An entry without rules names every result except rule errors.
 */
const namesOf = (rule: Rule | undefined, result: LintResult): readonly string[] => {
  if (rule === undefined || result.code === "rule-error") return [result.code]
  return [rule.name, result.code, ...(rule.canonical === undefined ? [] : [rule.canonical]), ...(rule.aliases ?? [])]
}

const matches = (rules: readonly string[], names: readonly string[], result: LintResult): boolean =>
  rules.length === 0 ? result.code !== "rule-error" : rules.some((name) => names.includes(name))

const NONE: ExactFilter = { suppresses: () => false, count: 0 }

/** The filter of a list of exact suppressions: entries indexed by source and path, one lookup per result. */
export const exactFilter = (suppressions: readonly ExactSuppression[] | undefined): ExactFilter => {
  if (suppressions === undefined || suppressions.length === 0) return NONE
  const index = new Map<string, (readonly string[])[]>()
  for (const { source, path, rules } of suppressions) {
    const key = keyOf(source, path)
    const list = index.get(key)
    if (list === undefined) index.set(key, [rules])
    else list.push(rules)
  }
  let count = 0
  return {
    suppresses: (rule, result) => {
      const entries = index.get(keyOf(result.source, result.path))
      if (entries === undefined) return false
      const names = namesOf(rule, result)
      if (!entries.some((rules) => matches(rules, names, result))) return false
      count++
      return true
    },
    get count() {
      return count
    },
  }
}
