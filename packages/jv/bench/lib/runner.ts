// Fresh process per cell, cells interleaved, their order reversed every round; the environment and every sample are
// written to `bench/results/<name>.json` (fixed key order, two-space JSON) for `report.ts`.
//
// BENCH_ROUNDS overrides each benchmark's number of rounds.

import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { cpus, loadavg, totalmem } from "node:os"
import { join, resolve } from "node:path"

export const BENCH = resolve(import.meta.dirname, "..")
export const RESULTS = join(BENCH, "results")

export interface Cell {
  readonly id: string
  /** The worker script (relative to `bench/`) and its arguments. */
  readonly args: readonly string[]
}

export interface Environment {
  readonly date: string
  readonly node: string
  readonly platform: string
  readonly cpu: string
  readonly cores: number
  readonly memoryGiB: number
  /** 1, 5 and 15 minute load averages when the benchmark started and when it ended. */
  readonly loadStart: readonly number[]
  readonly loadEnd: readonly number[]
  /** `high` when a 1-minute load average was above a quarter of the cores: the numbers are less reliable. */
  readonly load: "normal" | "high"
}

export interface Sample {
  /** Wall time of the whole process, spawn to exit. */
  readonly processMs: number
  /** What the worker printed. */
  readonly [key: string]: unknown
}

export interface CellResult {
  readonly id: string
  readonly samples: readonly Sample[]
}

const round = (value: number): number => Math.round(value * 1000) / 1000

const load = (): number[] => loadavg().map((value) => Math.round(value * 100) / 100)

/** Numbers rounded to microseconds, keys in the order the worker printed them. */
const tidy = (value: unknown): unknown => {
  if (typeof value === "number") return round(value)
  if (Array.isArray(value)) return value.map(tidy)
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, tidy(item)]))
  return value
}

const spawn = (cell: Cell): Sample => {
  const started = performance.now()
  const child = spawnSync(process.execPath, cell.args, { cwd: BENCH, encoding: "utf8", maxBuffer: 1 << 26 })
  const processMs = performance.now() - started
  if (child.status !== 0) throw new Error(`${cell.id}: exit ${child.status}\n${child.stderr}`)
  const printed = JSON.parse(child.stdout) as Record<string, unknown>
  return { processMs: round(processMs), ...(tidy(printed) as Record<string, unknown>) }
}

export const roundsOf = (fallback: number): number => {
  const value = Number(process.env["BENCH_ROUNDS"] ?? fallback)
  return Number.isInteger(value) && value > 0 ? value : fallback
}

/** Runs every cell once per round, the order reversed every other round. */
export const runCells = (cells: readonly Cell[], rounds: number): CellResult[] => {
  const samples = new Map<string, Sample[]>(cells.map((cell) => [cell.id, []]))
  for (let r = 0; r < rounds; r++) {
    const order = r % 2 === 0 ? cells : cells.toReversed()
    for (const cell of order) samples.get(cell.id)?.push(spawn(cell))
    process.stderr.write(`round ${r + 1}/${rounds}\n`)
  }
  return cells.map((cell) => ({ id: cell.id, samples: samples.get(cell.id) ?? [] }))
}

export const environment = (date: Date, loadStart: readonly number[]): Environment => {
  const loadEnd = load()
  const cores = cpus().length
  return {
    date: date.toISOString().slice(0, 19) + "Z",
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    cpu: cpus()[0]?.model ?? "unknown",
    cores,
    memoryGiB: Math.round(totalmem() / 2 ** 30),
    loadStart,
    loadEnd,
    load: Math.max(loadStart[0] ?? 0, loadEnd[0] ?? 0) > cores / 4 ? "high" : "normal",
  }
}

export const startLoad = load

const version = (name: string): string => {
  const file = join(BENCH, "node_modules", name, "package.json")
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version
}

/** The versions of the measured packages, as installed in the bench project. */
export const versions = (): Record<string, string> =>
  Object.fromEntries(["@api-spec/jv", "ajv", "ajv-draft-04", "ajv-formats"].map((name) => [name, version(name)]))

/** Writes `results/<name>.json`. */
export const writeResult = (name: string, result: object): void => {
  writeFileSync(join(RESULTS, `${name}.json`), `${JSON.stringify(result, null, 2)}\n`)
  process.stderr.write(`wrote results/${name}.json\n`)
}
