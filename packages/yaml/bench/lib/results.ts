// The benchmarks' results: each script writes one JSON file, `results/<bench>.json` (a fixed name per script, keys in
// a fixed order), with the environment of the run; `report.ts` renders the Markdown from these files. A run overwrites
// its file; `YAML_BENCH_RESULTS` names another directory (for trial runs), `BENCH_DATE` the date recorded.

import { mkdirSync, writeFileSync } from "node:fs"
import { arch, cpus, loadavg, platform } from "node:os"
import { join } from "node:path"

export const RESULTS = process.env["YAML_BENCH_RESULTS"] ?? join(import.meta.dirname, "..", "results")

/** Where and when a result was measured; `loads`: the 1-minute load average per round (or its range when recorded). */
export interface Environment {
  readonly date: string
  readonly node: string
  readonly machine: string | null
  readonly platform: string | null
  readonly loads: readonly number[]
}

/** A number as results keep it: one decimal below 100, whole from 100 up. */
export const rounded = (value: number): number =>
  Number.isFinite(value) ? (Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10) : value

/** A share (0 to 1) to two decimals. */
export const share = (value: number): number => Math.round(value * 100) / 100

export const environment = (loads: readonly number[] = [loadavg()[0] ?? 0]): Environment => ({
  date: process.env["BENCH_DATE"] ?? new Date().toISOString().slice(0, 10),
  node: process.version,
  machine: `${cpus()[0]?.model ?? "unknown"} (${cpus().length} cores)`,
  platform: `${platform()} ${arch()}`,
  loads: loads.map(rounded),
})

/** Writes `results/<bench>.json`: the bench's name, the environment, then `value`'s keys in their order. */
export const writeResult = (bench: string, value: object, loads?: readonly number[]): void => {
  mkdirSync(RESULTS, { recursive: true })
  const file = join(RESULTS, `${bench}.json`)
  writeFileSync(file, `${JSON.stringify({ bench, environment: environment(loads), ...value }, null, 2)}\n`)
  process.stderr.write(`written ${file}\n`)
}

/** One cell of a timing table: the input, what ran, median and minimum ms per pass, MB allocated, the GC share. */
export interface TimingCell {
  readonly input: string
  readonly cell: string
  readonly medianMs: number
  readonly minMs: number | null
  readonly allocatedMB: number
  readonly gcShare: number | null
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

/** The cells of a timing run (keyed `<input> <cell>`, samples over all rounds), printed as a table on the way. */
export const timingCells = (
  results: ReadonlyMap<string, { samples: number[]; allocated: number; gc?: number }>,
): TimingCell[] => {
  const cells = [...results].map(([key, entry]): TimingCell => {
    const [input = "", cell = ""] = key.split(" ")
    return {
      input,
      cell,
      medianMs: rounded(median(entry.samples)),
      minMs: rounded(Math.min(...entry.samples)),
      allocatedMB: rounded(entry.allocated / 1e6),
      gcShare: entry.gc === undefined ? null : share(entry.gc),
    }
  })
  console.log("| input | cell | median ms | min ms | allocated MB | GC share |\n|---|---|---|---|---|---|")
  for (const c of cells)
    console.log(`| ${c.input} | ${c.cell} | ${c.medianMs} | ${c.minMs} | ${c.allocatedMB} | ${c.gcShare ?? "-"} |`)
  return cells
}

/** Counts by source (`cli`, `corpus`, `test-corpus`, `suite`, `fuzz`), in the order the sources came. */
export const totals = (counts: ReadonlyMap<string, number>): Record<string, number> => Object.fromEntries(counts)

/** A differential's differences counted by source and cause (keys `<source>\t<cause>`), sorted by code point. */
export const causeRows = (counts: ReadonlyMap<string, number>): { source: string; cause: string; count: number }[] =>
  [...counts]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, count]) => {
      const [source = "", cause = ""] = key.split("\t")
      return { source, cause, count }
    })
