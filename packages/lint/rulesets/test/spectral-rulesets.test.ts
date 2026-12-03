// Spectral's rule scenarios (packages/rulesets/src/{oas,asyncapi}/__tests__ of Spectral 6.17.1, converted by
// scripts/convert/spectral-rulesets-convert.ts) through the engine with the built-in rulesets: each scenario's ruleset
// (`spectral:oas`, `spectral:asyncapi` and `spectral:arazzo` off, the scenario's rule on), its document and files, and
// the full results compared with the results Spectral 6.17.1 recorded (code, message, path, severity, source, range,
// order). Known differences are listed with their cause.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { comparable, type Comparable, type FixtureRuleset, fixtureRuleset, lintCase, VIRTUAL_ROOT } from "./scenario.ts"

const FIXTURES = join(import.meta.dirname, "fixtures/spectral-rulesets")

interface Scenario {
  readonly id: string
  readonly rule: string
  readonly ruleset: FixtureRuleset
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
  readonly parser: "json" | "yaml"
  readonly sourceless?: boolean
  readonly files?: Readonly<Record<string, string>>
  readonly remote?: Readonly<Record<string, string>>
  readonly spectral: { readonly results: readonly Comparable[] }
}

const scenarios: Scenario[] = ["oas", "asyncapi"].flatMap((family) =>
  readdirSync(join(FIXTURES, family))
    .filter((file) => file.endsWith(".json"))
    .sort()
    .flatMap((file) => JSON.parse(readFileSync(join(FIXTURES, family, file), "utf8")) as Scenario[]),
)

const ROOT_POINTER =
  "resolver: `$ref: '#/'` is read as a reference to the root; json-ref-resolver reads the member named '' and reports \"'#/' does not exist\" (request to @fast-lint/resolver)"
const POINTER_FIRST =
  "resolver: a reference `'$'#@!!!' What?'` is reported as an invalid JSON pointer; json-ref-resolver first tries to read the file `'$'` and reports ENOENT (request to @fast-lint/resolver)"
const REF_CHAIN =
  "resolver: `graph.overallOrder()` misses the target of a reference reached through a chain back into the entry (`x-hook` → indirect.2 `ExtHooked` → indirect.1 `#/definitions/Hooked`), so `Hooked` is reported unused (request to @fast-lint/resolver)"

/** Scenario id → why fast-lint's results differ from Spectral's (DECISIONS.md, requests to other packages). */
const KNOWN: Readonly<Record<string, string>> = {
  "spectral-rulesets/oas/array-items#2": ROOT_POINTER,
  "spectral-rulesets/oas/array-items#5": ROOT_POINTER,
  "spectral-rulesets/oas/no-$ref-siblings#1": ROOT_POINTER,
  "spectral-rulesets/oas/oas2-unused-definition#1": POINTER_FIRST,
  "spectral-rulesets/oas/oas3-unused-component#1": POINTER_FIRST,
  "spectral-rulesets/oas/oas2-unused-definition#6": REF_CHAIN,
  "spectral-rulesets/oas/oas3-unused-component#6": REF_CHAIN,
  "spectral-rulesets/oas/oas3-schema#0":
    "D-06: the source-less entry's file references resolve against the root (Spectral: the working directory), and `../common/models/error.yaml` is outside it",
}

const run = async (scenario: Scenario): Promise<Comparable[]> => {
  const text = scenario.documents[scenario.entry] ?? ""
  const results = await lintCase({
    ruleset: fixtureRuleset(scenario.ruleset),
    text,
    source: scenario.sourceless === true ? null : `${VIRTUAL_ROOT}/${scenario.entry}`,
    parser: scenario.parser,
    ...(scenario.files === undefined ? {} : { files: scenario.files }),
    ...(scenario.remote === undefined ? {} : { remote: scenario.remote }),
  })
  return results.map(comparable)
}

const totals = { cases: 0, identical: 0, known: 0 }

describe("Spectral rule scenarios (spectral:oas, spectral:asyncapi)", () => {
  it.each(scenarios.map((scenario) => [scenario.id, scenario] as const))("%s", async (id, scenario) => {
    const actual = await run(scenario)
    totals.cases++
    const same = JSON.stringify(actual) === JSON.stringify(scenario.spectral.results)
    if (same) totals.identical++
    if (KNOWN[id] !== undefined) {
      totals.known++
      expect(same).toBe(false)
      return
    }
    expect(actual).toEqual(scenario.spectral.results)
  })

  it("summary", () => {
    console.log(
      `spectral-rulesets: ${totals.cases} scenarios, ${totals.identical} identical, ${totals.known} known differences`,
    )
    expect(totals.cases).toBe(600)
  })
})
