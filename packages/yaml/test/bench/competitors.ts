// The parser comparison: every (input, parser, capability) cell in fresh processes, interleaved, the order
// reversed every round, the load average recorded per round.
//   node --conditions=source test/bench/competitors.ts [rounds] [input...] > results.json
// Prints a JSON report (samples per cell over all rounds: min, median, max; allocation; GC share; max RSS; errors)
// and a Markdown table on stderr.

import { execFileSync } from "node:child_process"
import { loadavg } from "node:os"
import { fileURLToPath } from "node:url"
import { INPUTS } from "./inputs.ts"
import { PARSERS } from "./parsers.ts"

const CAPABILITIES = ["data", "full", "tree"] as const
/** A cell (one process: warm-up and timed iterations) that takes longer is recorded as a timeout. */
const TIMEOUT_MS = 180_000
const worker = fileURLToPath(new URL("./worker.ts", import.meta.url))
const rounds = Number(process.argv[2] ?? 3)
const only = process.argv.slice(3)
const inputs = INPUTS.filter((input) => only.length === 0 || only.includes(input.name))

interface Cell {
  readonly input: string
  readonly parser: string
  readonly capability: string
  samples: number[]
  allocated: number[]
  gc: number[]
  rss: number[]
  error?: string
}

const cells: Cell[] = []
for (const input of inputs) {
  for (const parser of PARSERS) {
    for (const capability of CAPABILITIES) {
      if (parser[capability] === undefined) continue
      if (parser.name === "JSON.parse" && input.name !== "json") continue
      cells.push({ input: input.name, parser: parser.name, capability, samples: [], allocated: [], gc: [], rss: [] })
    }
  }
}

const iterationsFor = (input: string): [number, number] =>
  input === "corpus" || input === "json" ? [5, 2] : input === "small" ? [30, 10] : [10, 3]

const loads: number[] = []
for (let round = 0; round < rounds; round++) {
  loads.push(loadavg()[0] ?? 0)
  const order = round % 2 === 0 ? cells : cells.toReversed()
  for (const cell of order) {
    if (cell.error !== undefined) continue
    const [iterations, warmup] = iterationsFor(cell.input)
    let out: string
    try {
      out = execFileSync(
        process.execPath,
        [
          "--conditions=source",
          "--max-old-space-size=8192",
          worker,
          cell.parser,
          cell.capability,
          cell.input,
          String(iterations),
          String(warmup),
        ],
        { encoding: "utf8", maxBuffer: 1 << 24, timeout: TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] },
      )
    } catch {
      out = JSON.stringify({ error: `no result within ${TIMEOUT_MS / 1000} s` })
    }
    const result = JSON.parse(out.trim().split("\n").pop() ?? "{}") as {
      samples?: number[]
      allocated?: number
      gc?: number
      rss?: number
      error?: string
    }
    if (result.error !== undefined) cell.error = result.error
    cell.samples.push(...(result.samples ?? []))
    if (result.allocated !== undefined) cell.allocated.push(result.allocated)
    if (result.gc !== undefined) cell.gc.push(result.gc)
    if (result.rss !== undefined) cell.rss.push(result.rss)
  }
  process.stderr.write(`round ${round + 1}/${rounds} done (load ${loads[round]?.toFixed(1)})\n`)
}

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? Number.NaN
const summary = cells.map((cell) => ({
  input: cell.input,
  parser: cell.parser,
  capability: cell.capability,
  error: cell.error,
  min: Math.min(...cell.samples),
  median: median(cell.samples),
  max: Math.max(...cell.samples),
  allocatedMB: median(cell.allocated) / 1e6,
  gcShare: median(cell.gc),
  rssMB: Math.max(...cell.rss) / 1e6,
}))
console.log(JSON.stringify({ node: process.version, rounds, loads, summary }, null, 2))
for (const row of summary) {
  process.stderr.write(
    `| ${row.input} | ${row.parser} | ${row.capability} | ${row.error?.split("\n")[0] ?? `${row.median.toFixed(1)} (${row.min.toFixed(1)}–${row.max.toFixed(1)})`} | ${row.error === undefined ? `${row.allocatedMB.toFixed(0)} | ${(100 * row.gcShare).toFixed(0)}% | ${row.rssMB.toFixed(0)}` : "- | - | -"} |\n`,
  )
}
