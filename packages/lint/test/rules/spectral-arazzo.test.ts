// Spectral's Arazzo function tests as rule scenarios (packages/rulesets/src/arazzo/functions/__tests__ of Spectral
// 6.17.1, converted by scripts/convert/spectral-arazzo-convert.ts): each recorded input linted as an Arazzo document
// with the ruleset `spectral:asyncapi`, `spectral:oas` and `spectral:arazzo` off and the rule that uses the function
// on, through the engine; the full results (code, message, path, severity, range, order) must equal the results
// Spectral 6.17.1 recorded.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { comparable, type Comparable, type FixtureRuleset, fixtureRuleset, lintCase } from "./scenario.ts"

const FIXTURES = join(import.meta.dirname, "fixtures/spectral-arazzo")

interface Scenario {
  readonly id: string
  readonly rule: string
  readonly ruleset: FixtureRuleset
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
  readonly spectral: { readonly results: readonly Comparable[] }
}

const scenarios: Scenario[] = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .flatMap((file) => JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Scenario[])

const totals = { cases: 0, identical: 0, withResults: 0 }

describe("Spectral's Arazzo scenarios (spectral:arazzo)", () => {
  it.each(scenarios.map((scenario) => [scenario.id, scenario] as const))("%s", async (_id, scenario) => {
    const results = await lintCase({
      ruleset: fixtureRuleset(scenario.ruleset),
      text: scenario.documents[scenario.entry] ?? "",
      source: null,
      parser: "yaml",
    })
    const actual = results.map(comparable)
    totals.cases++
    if (scenario.spectral.results.some((result) => result.code === scenario.rule)) totals.withResults++
    if (JSON.stringify(actual) === JSON.stringify(scenario.spectral.results)) totals.identical++
    expect(actual).toEqual(scenario.spectral.results)
  })

  it("summary", () => {
    console.log(
      `spectral-arazzo: ${totals.cases} scenarios (${totals.withResults} with results of their rule), ${totals.identical} identical`,
    )
    expect(totals.cases).toBe(107)
  })
})
