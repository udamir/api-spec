// `parseDocument` against aspec's CLI's strict parse (yaml 2.9.1 with ranges by pointer, `packages/cli`), yaml's
// `parseDocument` and the package's Spectral reader, each cell in a fresh process, interleaved, the order reversed
// every round (the package's method, `test/parse/bench.ts`):
//   node --conditions=source test/document/bench.ts [rounds]               the table (median of rounds, ms per pass)
//   node --conditions=source test/document/bench.ts --cell <name> <input>  one cell: JSON samples
// Cells: `json-model` (`parseDocument` with `jsonModel: true`, `duplicateKeys: 'first'`: the CLI's read, spans kept
// for `locate`), `json-model+ranges` (the same, and the CLI's result: findings and every node's range by pointer
// through `locate`), `comments` (`comments: true`), `parse` (the data alone, the floor), `cli` (the CLI's
// `parseYaml`), `yaml` (yaml 2.9.1 `parseDocument`: nodes with ranges and comments), `spectral` (this package's
// Spectral reader: tree and data). Inputs: the 49 corpus YAML documents, Stripe.

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { loadavg } from "node:os"
import { PerformanceObserver } from "node:perf_hooks"
import { getHeapStatistics } from "node:v8"
import { fileURLToPath } from "node:url"
import { corpusYaml } from "../bench/corpus.ts"

const require = createRequire(import.meta.url)

const INPUTS: Record<string, () => string[]> = {
  corpus: () => corpusYaml().map((input) => input.text),
  stripe: () =>
    corpusYaml()
      .filter((input) => input.name === "oas-stripe_com.yaml")
      .map((input) => input.text),
}

type Run = (text: string) => unknown

const document = async () => await import("../../src/document/index.ts")

const CELLS: Record<string, () => Promise<Run>> = {
  "json-model": async () => {
    const { parseDocument } = await document()
    return (text) => parseDocument(text, { jsonModel: true, duplicateKeys: "first" })
  },
  "json-model+ranges": async () => (await import("./cli.ts")).viaDocument,
  comments: async () => {
    const { parseDocument } = await document()
    return (text) => parseDocument(text, { comments: true, duplicateKeys: "first" })
  },
  parse: async () => {
    const { parse } = await import("../../src/parse/index.ts")
    return (text) => parse(text, { duplicateKeys: "first" })
  },
  cli: async () => await (await import("./cli.ts")).loadCli(),
  yaml: async () => {
    const { parseDocument } = require("yaml") as { parseDocument: (text: string, options: object) => unknown }
    return (text) => parseDocument(text, { uniqueKeys: false })
  },
  spectral: async () => (await import("../../src/spectral.ts")).parse,
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

const cell = async (name: string, input: string): Promise<void> => {
  const run = await (CELLS[name] as () => Promise<Run>)()
  const texts = (INPUTS[input] as () => string[])()
  const once = (): number => {
    const started = performance.now()
    for (const text of texts) run(text)
    return performance.now() - started
  }
  for (let i = 0; i < 3; i++) once()
  let gc = 0
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) gc += entry.duration
  })
  observer.observe({ entryTypes: ["gc"] })
  const samples: number[] = []
  const allocated: number[] = []
  for (let i = 0; i < 5; i++) {
    const before = getHeapStatistics().total_allocated_bytes
    samples.push(once())
    allocated.push(getHeapStatistics().total_allocated_bytes - before)
  }
  await new Promise((resolve) => setTimeout(resolve, 10))
  observer.disconnect()
  const total = samples.reduce((sum, value) => sum + value, 0)
  console.log(JSON.stringify({ samples, allocated: median(allocated), gc: gc / total }))
}

interface Result {
  samples: number[]
  allocated: number
  gc: number
}

const table = (rounds: number, only: readonly string[]): void => {
  const self = fileURLToPath(import.meta.url)
  const names = only.length > 0 ? only : Object.keys(CELLS)
  const cells = Object.keys(INPUTS).flatMap((input) => names.map((name) => ({ name, input })))
  const results = new Map<string, Result>()
  const load: number[] = []
  for (let round = 0; round < rounds; round++) {
    load.push(loadavg()[0] ?? 0)
    for (const { name, input } of round % 2 === 0 ? cells : cells.toReversed()) {
      const args = ["--conditions=source", self, "--cell", name, input]
      const result = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" })) as Result
      const entry = results.get(`${input} ${name}`) ?? { samples: [], allocated: result.allocated, gc: result.gc }
      entry.samples.push(...result.samples)
      results.set(`${input} ${name}`, entry)
    }
  }
  console.log(`load ${load.map((value) => value.toFixed(1)).join(" ")}`)
  console.log("| input | cell | median ms | min ms | allocated MB | GC share |\n|---|---|---|---|---|---|")
  for (const [key, entry] of results) {
    const [input, name] = key.split(" ")
    console.log(
      `| ${input} | ${name} | ${median(entry.samples).toFixed(1)} | ${Math.min(...entry.samples).toFixed(1)} | ${(entry.allocated / 1e6).toFixed(0)} | ${(entry.gc * 100).toFixed(0)} % |`,
    )
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args[0] === "--cell") await cell(args[1] ?? "json-model", args[2] ?? "corpus")
  else table(Number(args[0] ?? 3), args.slice(1))
}
