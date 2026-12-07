// The writer comparison: every (writer, kind, input) cell in fresh processes, interleaved, the order reversed every
// round, the load average recorded per round.
//   node test/bench/emit.ts [rounds] [kind...]      (after `pnpm build`: `@api-spec/yaml` is measured from dist)
// Prints a Markdown table (median ms per iteration, ns per call, MB allocated per iteration, GC share).

import { execFileSync } from "node:child_process"
import { loadavg } from "node:os"
import { fileURLToPath } from "node:url"

const worker = fileURLToPath(new URL("./emit-worker.ts", import.meta.url))
const rounds = Number(process.argv[2] ?? 3)
const kinds = process.argv.slice(3)

const CELLS: readonly (readonly [string, string, string])[] = [
  ...["@api-spec/yaml", "viewer yamlString", "yaml 2.9.1", "js-yaml 4.3.2"].flatMap((writer) =>
    ["scalar", "key"].map((kind) => [writer, kind, "stripe"] as const),
  ),
  ...["@api-spec/yaml", "yaml 2.9.1", "js-yaml 4.3.2", "JSON.stringify"].flatMap((writer) =>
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
    const out = execFileSync(process.execPath, [worker, writer, kind, input, iterations, warmup], {
      encoding: "utf8",
      maxBuffer: 1 << 24,
    })
    const key = `${writer}|${kind}|${input}`
    results.set(key, [...(results.get(key) ?? []), JSON.parse(out) as Sample])
  }
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0
const lines = [
  "| Writer | Kind | Input | ms / iteration | ns / call | MB / iteration | GC share |",
  "|---|---|---|---|---|---|---|",
]
for (const [writer, kind, input] of CELLS) {
  const cell = results.get(`${writer}|${kind}|${input}`) ?? []
  const ms = median(cell.flatMap((sample) => sample.samples))
  const calls = cell[0]?.calls ?? 1
  const mb = median(cell.map((sample) => sample.allocated)) / 1e6
  const gc = median(cell.map((sample) => sample.gcShare))
  lines.push(
    `| ${writer} | ${kind} | ${input} | ${ms.toFixed(1)} | ${((ms * 1e6) / calls).toFixed(0)} | ${mb.toFixed(1)} | ${(gc * 100).toFixed(0)} % |`,
  )
}
process.stdout.write(
  `${lines.join("\n")}\n\nload average per round: ${loads.map((load) => load.toFixed(1)).join(", ")}\n`,
)
