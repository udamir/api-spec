// The built-in `spectral:oas` and `spectral:asyncapi` (every rule on) through the engine on the reference corpus,
// against Spectral 6.17.1 with its own rulesets run in the test: identical results except the documented decisions
// (D-06 reference policy, D-20 exact paths). A sample by default; every document with FAST_LINT_FULL=1.
// The same documents are linted again with memoization off (no function declares `memoKey`): identical results.

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { LintStats } from "@aspec/lint-engine"
import { describe, expect, it } from "vite-plus/test"
import { builtinFor, classify, CORPUS, corpusDocuments, engineRun, resultKey, spectralRun } from "./corpus.ts"

const stats = (): LintStats => ({ visited: 0, replayed: 0, calls: 0, memoHits: 0, modelNodes: 0, resolved: false })

describe.skipIf(!existsSync(CORPUS))("spectral:oas and spectral:asyncapi vs Spectral 6.17.1 on the corpus", () => {
  const totals = { documents: 0, results: 0, identical: 0, d06: 0, d20: 0, memoHits: 0, calls: 0, memo: 0, plain: 0 }

  it.each(corpusDocuments())("%s", async (name) => {
    const source = join(CORPUS, name)
    const text = readFileSync(source, "utf8")
    const expected = await spectralRun(name, text, source)
    const counters = stats()
    let start = performance.now()
    const actual = await engineRun(builtinFor(name), text, source, counters)
    totals.memo += performance.now() - start
    start = performance.now()
    const plain = await engineRun(builtinFor(name, false), text, source)
    totals.plain += performance.now() - start
    const outcome = classify(expected, actual)
    totals.documents++
    totals.results += outcome.results
    totals.d06 += outcome.d06
    totals.d20 += outcome.d20
    totals.memoHits += counters.memoHits
    totals.calls += counters.calls
    if (outcome.sameOrder) totals.identical++
    expect(outcome.unexplained).toEqual([])
    expect(plain.map(resultKey)).toEqual(actual.map(resultKey))
  })

  it("summary", () => {
    const { memo, plain, ...counts } = totals
    console.log(
      `corpus: ${JSON.stringify(counts)}; lint with memo ${(memo / 1000).toFixed(2)} s, without ${(plain / 1000).toFixed(2)} s`,
    )
    expect(totals.documents).toBeGreaterThan(0)
  })
})
