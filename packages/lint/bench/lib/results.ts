// Machine-readable benchmark results: every benchmark of this project writes `results/<name>.json` through
// `writeResults` (a deterministic file name per benchmark and its arguments), with the environment of the run (date,
// Node version, machine, load average) and keys in code-point order. `report.ts` renders `README.md` from them.
//
// BENCH_RESULTS=<directory>: write there instead of `results/` (a trial run that must not replace the recorded results).

import { mkdirSync, writeFileSync } from "node:fs"
import { arch, cpus, loadavg, platform, release, totalmem } from "node:os"
import { join, resolve } from "node:path"

export const RESULTS_DIR = resolve(process.env["BENCH_RESULTS"] ?? join(import.meta.dirname, "../results"))

/** The environment of a run, recorded with its results. */
export interface Environment {
  readonly date: string
  readonly loadAverage: readonly number[]
  readonly machine: {
    readonly arch: string
    readonly cores: number
    readonly cpu: string
    readonly memoryGB: number
    readonly os: string
  }
  readonly node: string
}

const round2 = (value: number): number => Math.round(value * 100) / 100

export const environment = (): Environment => ({
  date: new Date().toISOString(),
  loadAverage: loadavg().map(round2),
  machine: {
    arch: arch(),
    cores: cpus().length,
    cpu: cpus()[0]?.model ?? "unknown",
    memoryGB: Math.round(totalmem() / 2 ** 30),
    os: `${platform()} ${release()}`,
  },
  node: process.version,
})

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== "object" || value === null) return value
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return Object.fromEntries(entries.map(([key, inner]) => [key, sorted(inner)]))
}

/** JSON with every object's keys in code-point order, one space of indentation, a final newline. */
export const stableJson = (value: unknown): string => `${JSON.stringify(sorted(value), null, 1)}\n`

/** A file-name part from free text: lowercase letters, digits and dashes. */
export const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

/** Writes `<RESULTS_DIR>/<name>.json`: the benchmark's name, its arguments, the environment and its data. */
export const writeResults = (name: string, args: readonly string[], data: object): string => {
  mkdirSync(RESULTS_DIR, { recursive: true })
  const file = join(RESULTS_DIR, `${name}.json`)
  writeFileSync(file, stableJson({ args, benchmark: name, environment: environment(), ...data }))
  process.stderr.write(`results written to ${file}\n`)
  return file
}
