// The parser comparison: every (input, parser, capability) cell in fresh processes, interleaved, the order
// reversed every round, the load average recorded per round.
//   node --conditions=source competitors.ts [rounds] [input...] [--dist]   (`pnpm competitors`)
// `@api-spec/yaml` from its source, or from its build with `--dist`. Writes `results/competitors.json` (per cell over
// all rounds: median, min and max ms, allocation, GC share, max RSS, or the error).

import { execFileSync } from "node:child_process"
import { loadavg } from "node:os"
import { fileURLToPath } from "node:url"
import { INPUTS } from "./lib/inputs.ts"
import { PARSERS } from "./lib/parsers.ts"
import { rounded, share, writeResult } from "./lib/results.ts"

const CAPABILITIES = ["data", "full"] as const
/** A cell (one process: warm-up and timed iterations) that takes longer is recorded as a timeout. */
const TIMEOUT_MS = 180_000
const worker = fileURLToPath(new URL("./lib/competitors-worker.ts", import.meta.url))
const args = process.argv.slice(2)
const dist = args.includes("--dist")
const positional = args.filter((arg) => arg !== "--dist")
const rounds = Number(positional[0] ?? 3)
const only = positional.slice(1)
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
          ...(dist ? [] : ["--conditions=source"]),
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
const cellsOut = cells.map((cell) => ({
  input: cell.input,
  parser: cell.parser,
  capability: cell.capability,
  error: cell.error ?? null,
  medianMs: cell.samples.length === 0 ? null : rounded(median(cell.samples)),
  minMs: cell.samples.length === 0 ? null : rounded(Math.min(...cell.samples)),
  maxMs: cell.samples.length === 0 ? null : rounded(Math.max(...cell.samples)),
  allocatedMB: cell.allocated.length === 0 ? null : rounded(median(cell.allocated) / 1e6),
  gcShare: cell.gc.length === 0 ? null : share(median(cell.gc)),
  rssMB: cell.rss.length === 0 ? null : rounded(Math.max(...cell.rss) / 1e6),
}))
for (const row of cellsOut)
  console.log(
    `| ${row.input} | ${row.parser} | ${row.capability} | ${row.error ?? row.medianMs} | ${row.allocatedMB} |`,
  )
writeResult("competitors", { method: { rounds, build: dist ? "dist" : "source" }, cells: cellsOut }, loads)
