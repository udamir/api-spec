// parser-js's rule scenarios mapped to `spectral:asyncapi` (asyncapi/parser-js, converted by
// scripts/convert/parser-js-rules.ts): each case's ruleset (`spectral:asyncapi` off, the mapped rules on) through the
// engine, compared with the results Spectral 6.17.1 recorded for it (`expect`, not parser-js's own expectation; see
// fixtures/parser-js/DIVERGENCES.md). Cases of parser-js-only rules are pending until a parser-js ruleset port exists.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { comparable, type Comparable, type FixtureRuleset, fixtureRuleset, lintCase } from "./scenario.ts"

const FIXTURES = join(import.meta.dirname, "fixtures/parser-js")

interface Case {
  readonly id: string
  readonly ruleset: FixtureRuleset
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
  readonly expect: {
    readonly match: "exact" | "subset" | "error"
    readonly results?: readonly Comparable[]
    readonly error?: string
  }
}

const cases: Case[] = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .flatMap((file) => JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Case[])

const mapped = cases.filter((c) => c.ruleset.extends.every(([name]) => name === "spectral:asyncapi"))

const run = async (c: Case): Promise<Comparable[]> =>
  (
    await lintCase({
      ruleset: fixtureRuleset(c.ruleset),
      text: c.documents[c.entry] ?? "",
      source: c.entry,
      parser: "json",
    })
  ).map(comparable)

const totals = { cases: 0, identical: 0, ruleErrors: 0 }

describe("parser-js scenarios on spectral:asyncapi", () => {
  it.each(mapped.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    const actual = await run(c)
    totals.cases++
    if (c.expect.match === "error") {
      // D-07: Spectral's lint throws; the engine reports the failing function as a `rule-error` result.
      totals.ruleErrors++
      expect(actual.filter((result) => result.code === "rule-error")).toHaveLength(1)
      return
    }
    expect(actual).toEqual(c.expect.results)
    totals.identical++
  })

  it.skip.each(cases.filter((c) => !mapped.includes(c)).map((c) => [c.id]))("%s (parser-js-only rule)", () => {})

  it("summary", () => {
    console.log(
      `parser-js: ${totals.cases} mapped cases, ${totals.identical} identical, ${totals.ruleErrors} rule errors (D-07)`,
    )
    expect(totals.cases).toBe(168)
  })
})
