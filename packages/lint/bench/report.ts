// Markdown tables from `bench/results/*.json` (written by `bench/run.ts`): per case the median wall time with the
// range of the runs, the median CPU time (user + system), the median maximum RSS, the result count (with every
// distinct count when runs disagree), the exit statuses and any failure.
//
//   node bench/report.ts > bench/results/summary.md

import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const RESULTS = join(resolve(import.meta.dirname, ".."), "bench/results")

interface Sample {
  readonly wall: number
  readonly cpu: number
  readonly rss: number
  readonly exits: readonly number[]
  readonly results: number | null
  readonly failures: readonly string[]
}

interface CaseResult {
  readonly id: string
  readonly tool: string
  readonly ruleset: string
  readonly input: string
  readonly processes: number
  readonly samples: readonly Sample[]
}

interface ScenarioResult {
  readonly scenario: string
  readonly runs: number
  readonly date: string
  readonly cases: readonly CaseResult[]
}

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? Number.NaN)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

const time = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`)
const mb = (bytes: number): string => `${Math.round(bytes / 1048576)} MB`

const row = (c: CaseResult): string => {
  const walls = c.samples.map((s) => s.wall)
  const counts = [...new Set(c.samples.map((s) => s.results))]
  const exits = [...new Set(c.samples.flatMap((s) => s.exits))].join(", ")
  const failures = [...new Set(c.samples.flatMap((s) => s.failures))]
  return [
    "",
    c.id,
    c.input,
    `${time(median(walls))} (${time(Math.min(...walls))}–${time(Math.max(...walls))}, n=${walls.length})`,
    time(median(c.samples.map((s) => s.cpu))),
    mb(median(c.samples.map((s) => s.rss))),
    counts.map((n) => (n === null ? "?" : n.toLocaleString("en-US"))).join(" / "),
    exits,
    failures.length === 0 ? "" : failures.join("; ").replaceAll("|", "\\|").replaceAll("\n", " ").slice(0, 300),
    "",
  ].join(" | ")
}

const table = (result: ScenarioResult): string =>
  [
    `## ${result.scenario} (${result.date.slice(0, 10)}; n = measured runs, after one unmeasured warm-up run)`,
    "",
    "| case | input | wall, median (min–max) | CPU, median | max RSS, median | results | exit | failures |",
    "|---|---|---|---|---|---|---|---|",
    ...result.cases.map((c) => row(c).trim()),
    "",
  ].join("\n")

const out: string[] = []
for (const name of ["startup", "per-file", "corpus", "stripe-split", "proto"]) {
  const file = join(RESULTS, `${name}.json`)
  if (existsSync(file)) out.push(table(JSON.parse(readFileSync(file, "utf8")) as ScenarioResult))
}
process.stdout.write(out.join("\n"))
