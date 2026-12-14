// Times QueryPlan against nimma 0.2.3 (Spectral's setup) on the corpus: every `given` of the `oas` and `asyncapi`
// rulesets, one plan per tree group as Spectral's runner builds one nimma instance per group, compile + query.
// The data is Spectral's parsed document, or with `--plain` a JSON.parse copy (plain objects with fast properties,
// closer to fast-lint's adapters).
// Run (from packages/lint): node --expose-gc --conditions=source bench/query-compare.ts [--plain] [name filter]

import { readdirSync } from "node:fs"
import { join } from "node:path"
import { QueryPlan } from "../src/query/plan.ts"
import { nimmaQuery } from "../test/query/oracle.ts"
import { givensFor, spectralDocument } from "../test/query/spectral.ts"
import { slug, writeResults } from "./results.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const plain = process.argv.includes("--plain")
const filter = process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? ""
const gc = (globalThis as { gc?: () => void }).gc

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

/** Median wall time of `runs` runs after one warm-up, with a GC before each run when available. */
const time = (fn: () => void, runs: number): number => {
  fn()
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    gc?.()
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }
  return median(samples)
}

const noop = (): void => undefined
const ms = (value: number): number => Math.round(value * 100) / 100
const print = (text: string): void => {
  process.stdout.write(`${text}\n`)
}
const totals = { nimma: 0, plan: 0, planQuery: 0, documents: 0 }
const rows: string[] = []
const documents: { document: string; nimmaMs: number; planMs: number; planQueryMs: number }[] = []

for (const name of readdirSync(CORPUS)
  .filter((file) => /\.(json|ya?ml)$/.test(file) && file.includes(filter))
  .sort()) {
  const parsed = spectralDocument(join(CORPUS, name)).data
  const data: unknown = plain ? JSON.parse(JSON.stringify(parsed)) : parsed
  const groups = givensFor(name, data)
  const runs = JSON.stringify(data).length > 3_000_000 ? 3 : 7
  let nimma = 0
  let plan = 0
  let planQuery = 0
  for (const givens of [groups.unresolved, groups.resolved].filter((group) => group.length > 0)) {
    nimma += time(() => nimmaQuery(givens, data), runs)
    plan += time(() => new QueryPlan(givens).run(data, noop), runs)
    const compiled = new QueryPlan(givens)
    planQuery += time(() => compiled.run(data, noop), runs)
  }
  totals.nimma += nimma
  totals.plan += plan
  totals.planQuery += planQuery
  totals.documents++
  documents.push({ document: name, nimmaMs: ms(nimma), planMs: ms(plan), planQueryMs: ms(planQuery) })
  rows.push(
    `| ${name} | ${nimma.toFixed(2)} | ${plan.toFixed(2)} | ${planQuery.toFixed(2)} | ${(nimma / plan).toFixed(1)}x |`,
  )
}

writeResults(`query-compare${plain ? "-plain" : ""}${filter === "" ? "" : `-${slug(filter)}`}`, process.argv.slice(2), {
  data: plain ? "plain copies" : "Spectral's parsed data",
  documents,
  totals: {
    nimmaMs: Math.round(totals.nimma),
    planMs: Math.round(totals.plan),
    planQueryMs: Math.round(totals.planQuery),
  },
})
print("| document | nimma compile+query ms | QueryPlan compile+query ms | QueryPlan query ms | speedup |")
print("|---|---|---|---|---|")
for (const row of rows) print(row)
print(
  `\n${totals.documents} documents (${plain ? "plain copies" : "Spectral's parsed data"}): nimma ${totals.nimma.toFixed(0)} ms, QueryPlan ${totals.plan.toFixed(0)} ms ` +
    `(query only ${totals.planQuery.toFixed(0)} ms), ${(totals.nimma / totals.plan).toFixed(2)}x`,
)
