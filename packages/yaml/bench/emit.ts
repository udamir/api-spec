// The writer comparison: every (writer, kind, input) cell in fresh processes, interleaved, the order reversed every
// round, the load average recorded per round.
//   node emit.ts [rounds] [kind...] [--source]   (`pnpm emit`; `@api-spec/yaml` from its build, so after `pnpm build`
//   in the package; from its source with `--source`)
// Writes `results/emit.json` (per cell: median ms per iteration, ns per call, MB allocated per iteration, GC share).

import { execFileSync } from "node:child_process"
import { loadavg } from "node:os"
import { fileURLToPath } from "node:url"
import { rounded, share, writeResult } from "./lib/results.ts"

const worker = fileURLToPath(new URL("./lib/emit-worker.ts", import.meta.url))
const args = process.argv.slice(2)
const source = args.includes("--source")
const positional = args.filter((arg) => arg !== "--source")
const rounds = Number(positional[0] ?? 3)
const kinds = positional.slice(1)

const CELLS: readonly (readonly [string, string, string])[] = [
  ...["@api-spec/yaml", "viewer yamlString", "yaml 2.9.1", "js-yaml 5.6.0"].flatMap((writer) =>
    ["scalar", "key"].map((kind) => [writer, kind, "stripe"] as const),
  ),
  ...["@api-spec/yaml", "yaml 2.9.1", "js-yaml 5.6.0", "JSON.stringify"].flatMap((writer) =>
    ["stripe", "corpus"].map((input) => [writer, "document", input] as const),
  ),
].filter(([, kind]) => kinds.length === 0 || kinds.includes(kind))

interface Sample {
  readonly samples: number[]
  readonly calls: number
  readonly allocated: number
  readonly gcShare: number
}

const results = new Map<string, Sample[]>()
const loads: number[] = []
for (let round = 0; round < rounds; round++) {
  loads.push(loadavg()[0] ?? 0)
  const order = round % 2 === 0 ? CELLS : CELLS.toReversed()
  for (const [writer, kind, input] of order) {
    const [iterations, warmup] = kind === "document" ? ["5", "2"] : ["10", "5"]
    const out = execFileSync(
      process.execPath,
      [...(source ? ["--conditions=source"] : []), worker, writer, kind, input, iterations, warmup],
      {
        encoding: "utf8",
        maxBuffer: 1 << 24,
      },
    )
    const key = `${writer}|${kind}|${input}`
    results.set(key, [...(results.get(key) ?? []), JSON.parse(out) as Sample])
  }
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0
const cells = CELLS.map(([writer, kind, input]) => {
  const cell = results.get(`${writer}|${kind}|${input}`) ?? []
  const ms = median(cell.flatMap((sample) => sample.samples))
  const calls = cell[0]?.calls ?? 1
  return {
    writer,
    kind,
    input,
    calls,
    medianMs: rounded(ms),
    nsPerCall: kind === "document" ? null : Math.round((ms * 1e6) / calls),
    allocatedMB: rounded(median(cell.map((sample) => sample.allocated)) / 1e6),
    gcShare: share(median(cell.map((sample) => sample.gcShare))),
  }
})
for (const c of cells)
  console.log(`| ${c.writer} | ${c.kind} | ${c.input} | ${c.medianMs} | ${c.nsPerCall ?? ""} | ${c.allocatedMB} |`)
writeResult("emit", { method: { rounds, build: source ? "source" : "dist" }, cells }, loads)
