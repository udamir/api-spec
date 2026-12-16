// `json`: the results as a JSON array, two-space indented, in the order given. Each result's members in a fixed order;
// absent members are left out. Sources are written as the results carry them.

import type { LintResult } from "../core/index.ts"

const ORDER = [
  "code",
  "tool",
  "severity",
  "message",
  "source",
  "path",
  "range",
  "documentationUrl",
  "canonical",
  "onKey",
  "from",
  "related",
  "suggest",
] as const satisfies readonly (keyof LintResult)[]

const ordered = (result: LintResult): Record<string, unknown> => {
  const entry: Record<string, unknown> = {}
  for (const key of ORDER) if (result[key] !== undefined) entry[key] = result[key]
  return entry
}

export const json = (results: readonly LintResult[]): string => `${JSON.stringify(results.map(ordered), null, 2)}\n`
