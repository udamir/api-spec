// Differential test against nimma 0.2.3 as Spectral 6.17.1 runs it: every `given` of the `oas` and `asyncapi`
// rulesets (aliases expanded for the document's formats), grouped per tree as Spectral's runner groups them, on the
// real-world corpus. Paths (with segment types), values (by identity) and order must be identical. The default run
// checks a subset; FAST_LINT_FULL=1 checks every document.

import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compareMatches, nimmaMatches, planMatches, sharedNodes } from "./oracle.ts"
import { givensFor, spectralDocument, spectralResolved } from "./spectral.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"

const SUBSET = [
  "aas-v2.6.0-streetlights-kafka.yml",
  "aas-v2.6.0-slack-rtm.yml",
  "aas-v3.0.0-streetlights_kafka_asyncapi.yml",
  "aas-v3.0.0-slack_rtm_asyncapi.yml",
  "oas-1forge_com.yaml",
  "oas-apisetu_gov_in_asrb.json",
  "oas-azure_com_search.json",
  "oas-klarna_com_payments.yaml",
  "oas-urlbox_io.json",
]

/** Documents whose resolved tree (Spectral's own resolver) is also queried. */
const RESOLVED = ["aas-v2.6.0-streetlights-kafka.yml", "oas-klarna_com_payments.yaml", "oas-azure_com_search.json"]

const documents = (): string[] =>
  FULL
    ? readdirSync(CORPUS)
        .filter((name) => /\.(json|ya?ml)$/.test(name))
        .sort()
    : SUBSET

const totals = { documents: 0, expressions: 0, matches: 0 }

const compareTree = (givens: readonly string[], data: unknown): void => {
  if (givens.length === 0) return
  const expected = nimmaMatches(givens, data)
  expect(compareMatches(expected, planMatches(givens, data))).toEqual([])
  expect(compareMatches(expected, planMatches(givens, data, { circular: true }))).toEqual([])
  totals.expressions += givens.length
  for (const matches of expected.values()) totals.matches += matches.length
}

describe.skipIf(!existsSync(CORPUS))("given expressions of Spectral's rulesets match as nimma matches them", () => {
  for (const name of documents()) {
    it(name, () => {
      const data = spectralDocument(join(CORPUS, name)).data
      const groups = givensFor(name, data)
      expect(groups.formats).toBeGreaterThan(0)
      compareTree(groups.unresolved, data)
      compareTree(groups.resolved, data)
      totals.documents++
    })
  }

  for (const name of RESOLVED) {
    it(`${name} (resolved tree, with shared-subtree replay)`, async () => {
      const file = join(CORPUS, name)
      const resolved = await spectralResolved(file)
      const givens = givensFor(name, spectralDocument(file).data).resolved
      compareTree(givens, resolved)
      const expected = nimmaMatches(givens, resolved)
      expect(compareMatches(expected, planMatches(givens, resolved, { shared: sharedNodes(resolved) }))).toEqual([])
    })
  }

  it("covered real matches", () => {
    expect(totals.matches).toBeGreaterThan(FULL ? 200_000 : 1000)
  })
})
