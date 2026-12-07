// Exact-pointer suppressions (design 13 F8): an ignore-file entry suppresses the results of its rules at exactly its
// source and path (with the missing member kept, F1), not below it as location overrides and cascading directives do.

import type { ExactSuppression, JsonPath, LintResult, RuleBase } from "@api-spec/lint-core"
import { fingerprint } from "./prepare.ts"

/** Counts and applies the exact suppressions of a run. */
export interface ExactFilter {
  /** True when an entry suppresses the result; `rule` is undefined for diagnostics (parser, `invalid-ref`, ...). */
  suppresses(rule: RuleBase | undefined, result: LintResult): boolean
  /** Results suppressed so far (distinct as the de-duplication counts them: one per fingerprint). */
  readonly count: number
  /** The entries that suppressed at least one result, in the order they were first used. */
  readonly used: readonly ExactSuppression[]
}

const keyOf = (source: string | undefined, path: JsonPath): string => JSON.stringify([source ?? null, path.map(String)])

/** The key of an entry that applies to every source (`anySource`). */
const anyKeyOf = (path: JsonPath): string => JSON.stringify(["*", path.map(String)])

/**
 * Names an entry can use: a diagnostic's code; a rule's name, result code, canonical id and aliases; a `rule-error`
 * only by that code. An entry without rules names every result except rule errors.
 */
const namesOf = (rule: RuleBase | undefined, result: LintResult): readonly string[] => {
  if (rule === undefined || result.code === "rule-error") return [result.code]
  return [rule.name, result.code, ...(rule.canonical === undefined ? [] : [rule.canonical]), ...(rule.aliases ?? [])]
}

const matches = (rules: readonly string[], names: readonly string[], result: LintResult): boolean =>
  rules.length === 0 ? result.code !== "rule-error" : rules.some((name) => names.includes(name))

const NONE: ExactFilter = { suppresses: () => false, count: 0, used: [] }

/** The filter of a list of exact suppressions: entries indexed by source and path, one lookup per result. */
export const exactFilter = (suppressions: readonly ExactSuppression[] | undefined): ExactFilter => {
  if (suppressions === undefined || suppressions.length === 0) return NONE
  const index = new Map<string, ExactSuppression[]>()
  for (const entry of suppressions) {
    const key = entry.anySource === true ? anyKeyOf(entry.path) : keyOf(entry.source, entry.path)
    const list = index.get(key)
    if (list === undefined) index.set(key, [entry])
    else list.push(entry)
  }
  const suppressed = new Set<string>()
  const used = new Set<ExactSuppression>()
  return {
    suppresses: (rule, result) => {
      const exact = index.get(keyOf(result.source, result.path))
      const any = index.get(anyKeyOf(result.path))
      if (exact === undefined && any === undefined) return false
      const entries = [...(exact ?? []), ...(any ?? [])]
      const names = namesOf(rule, result)
      const matching = entries.filter((entry) => matches(entry.rules, names, result))
      if (matching.length === 0) return false
      for (const entry of matching) used.add(entry)
      suppressed.add(fingerprint(result))
      return true
    },
    get count() {
      return suppressed.size
    },
    get used() {
      return [...used]
    },
  }
}
