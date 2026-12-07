// Redocly CLI 2.87.0's unit tests of the C4b rules (`packages/core/src/rules/**/__tests__`, converted by
// `scripts/convert/redocly-api-rule-tests.ts`; expected problems are Redocly CLI's for the same document and rules):
// each case compiled through the catalog under the Redocly profile, problems equal by rule, file, pointer, key flag
// and message. The cases that differ are listed with their cause.

import { describe, expect, it } from "vite-plus/test"
import { runCase, unitCases } from "./unit-cases.ts"

/** Cases that differ from Redocly, by `source :: name`, with the cause. */
const KNOWN: Readonly<Record<string, string>> = {
  "common/__tests__/no-unresolved-refs.test.ts :: should report on unresolved $ref yaml error":
    "a referenced file that is not valid YAML is parsed with diagnostics (fast-lint's parser diagnostics), not unresolved",
  "oas3/__tests__/component-name-unique.test.ts :: should use the title of a composed $ref, not the one it resolves to":
    "bundling merges a composed $ref's members into its target: the composition's own title is not a place of its own",
  "oas3/__tests__/component-name-unique.test.ts :: should use the component key of a re-exported schema":
    "bundling merges a composed $ref's members into its target: the composition's own title is not a place of its own",
}

const cases = unitCases()

describe("Redocly's unit tests of the C4b rules", () => {
  it("are converted", () => {
    expect(cases.length).toBe(160)
  })

  it.each(cases.map((item) => [`${item.source} :: ${item.name}`, item] as const))("%s", async (key, item) => {
    const { missing, extra } = await runCase(item)
    const equal = missing.length === 0 && extra.length === 0
    expect(equal ? undefined : key, JSON.stringify({ missing, extra }, null, 1)).toBe(
      Object.hasOwn(KNOWN, key) ? key : undefined,
    )
  })
})
