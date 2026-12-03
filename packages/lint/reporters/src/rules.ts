// Rule metadata lookups: Spectral's `getRuleDocumentationUrl`.

import type { FormatOptions, RuleMeta } from "./types.ts"

const indexes = new WeakMap<readonly RuleMeta[], ReadonlyMap<string, RuleMeta>>()

const ruleIndex = (rules: readonly RuleMeta[]): ReadonlyMap<string, RuleMeta> => {
  let index = indexes.get(rules)
  if (index === undefined) {
    const map = new Map<string, RuleMeta>()
    for (const rule of rules) if (!map.has(rule.name)) map.set(rule.name, rule)
    indexes.set(rules, map)
    index = map
  }
  return index
}

/** The rule's documentation URL, else `<ruleset documentation URL>#<code>`; undefined without rules or a URL. */
export const documentationLink = (code: string, options: FormatOptions): string | undefined => {
  if (options.rules === undefined) return undefined
  const rule = ruleIndex(options.rules).get(code)
  if (rule?.documentationUrl) return rule.documentationUrl
  return rule?.rulesetDocumentationUrl ? `${rule.rulesetDocumentationUrl}#${code}` : undefined
}
