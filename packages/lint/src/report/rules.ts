// The rule metadata of the options, looked up by tool and rule name, and the documentation link of a result.

import type { LintResult } from "../core/index.ts"
import type { FormatOptions, RuleMeta } from "./types.ts"

/** The rules of the options by tool and name; the first entry of a name wins. */
export class RuleIndex {
  private readonly byKey = new Map<string, RuleMeta>()

  constructor(rules: readonly RuleMeta[] | undefined) {
    for (const rule of rules ?? []) {
      const key = RuleIndex.key(rule.tool, rule.name)
      if (!this.byKey.has(key)) this.byKey.set(key, rule)
    }
  }

  private static key(tool: string | undefined, name: string): string {
    return `${tool ?? ""}\u0000${name}`
  }

  /** The metadata of a rule of a tool (undefined: the native engine). */
  get(tool: string | undefined, name: string): RuleMeta | undefined {
    return this.byKey.get(RuleIndex.key(tool, name))
  }

  /** The metadata of the rule that reported a result. */
  of(result: LintResult): RuleMeta | undefined {
    return this.get(result.tool, result.code)
  }

  /** The rule's documentation link: its own URL, else `<rule set URL>#<name>`. */
  static ruleLink(rule: RuleMeta | undefined): string | undefined {
    if (rule === undefined) return undefined
    if (rule.documentationUrl !== undefined) return rule.documentationUrl
    return rule.rulesetDocumentationUrl === undefined ? undefined : `${rule.rulesetDocumentationUrl}#${rule.name}`
  }

  /** The documentation link of a result: the result's own URL, else its rule's link. */
  link(result: LintResult): string | undefined {
    return result.documentationUrl ?? RuleIndex.ruleLink(this.of(result))
  }
}

/** The rule index of the options. */
export const ruleIndex = (options: FormatOptions): RuleIndex => new RuleIndex(options.rules)
