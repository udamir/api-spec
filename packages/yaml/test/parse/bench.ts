// `parse` against js-yaml's `load` and yaml's `parse`, each cell in a fresh process, interleaved, the order reversed
// every round (the package's method, `test/bench/competitors.ts`):
//   node --conditions=source test/parse/bench.ts [rounds]               the table (median of rounds, ms per pass)
//   node --conditions=source test/parse/bench.ts --cell <name> <input>  one cell: JSON samples
// Cells: `parse` (this package, from the build `dist/index.mjs` when `--dist` is given, else the source), `events`
// (every event and value, the floor under `parse`), `js-yaml` (`load`), `yaml` (`parse`, no alias limit).
// Inputs: the 49 corpus YAML documents, Stripe. Each cell reports time, allocated bytes and the GC share.

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { loadavg } from "node:os"
import { PerformanceObserver } from "node:perf_hooks"
import { getHeapStatistics } from "node:v8"
import { fileURLToPath, pathToFileURL } from "node:url"
import { SCALAR_EVENT } from "../../src/scanner/event-state.ts"
import { createParser, nextEvent } from "../../src/scanner/parser.ts"
import { corpusYaml } from "../bench/corpus.ts"

const require = createRequire(import.meta.url)
const DIST = fileURLToPath(new URL("../../dist/index.mjs", import.meta.url))

const INPUTS: Record<string, () => string[]> = {
  corpus: () => corpusYaml().map((input) => input.text),
  stripe: () =>
    corpusYaml()
      .filter((input) => input.name === "oas-stripe_com.yaml")
      .map((input) => input.text),
}

const events = (text: string): number => {
  const p = createParser(text)
  let length = 0
  for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) {
    if (kind === SCALAR_EVENT) length += p.value().length
    if (p.anchorStart !== -1) length += p.anchor()?.length ?? 0
  }
  return length
}

type Run = (text: string) => unknown

const CELLS: Record<string, (dist: boolean) => Promise<Run>> = {
  parse: async (dist) => {
    const module = (await import(dist ? pathToFileURL(DIST).href : "../../src/parse/index.ts")) as { parse: Run }
    return (text) => module.parse(text)
  },
  events: async () => events,
  "js-yaml": async () => (require("js-yaml") as { load: Run }).load,
  yaml: async () => {
    const { parse } = require("yaml") as { parse: (text: string, options: object) => unknown }
    return (text) => parse(text, { maxAliasCount: -1 })
  },
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

const cell = async (name: string, input: string, dist: boolean): Promise<void> => {
  const run = await (CELLS[name] as (dist: boolean) => Promise<Run>)(dist)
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
  for (let i = 0; i < 7; i++) {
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

const table = (rounds: number, dist: boolean): void => {
  const self = fileURLToPath(import.meta.url)
  const cells = Object.keys(INPUTS).flatMap((input) => Object.keys(CELLS).map((name) => ({ name, input })))
  const results = new Map<string, Result>()
  const load: number[] = []
  for (let round = 0; round < rounds; round++) {
    load.push(loadavg()[0] ?? 0)
    for (const { name, input } of round % 2 === 0 ? cells : cells.toReversed()) {
      const args = ["--conditions=source", self, "--cell", name, input, ...(dist ? ["--dist"] : [])]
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
  const dist = args.includes("--dist")
  const rest = args.filter((arg) => arg !== "--dist")
  if (rest[0] === "--cell") await cell(rest[1] ?? "parse", rest[2] ?? "corpus", dist)
  else table(Number(rest[0] ?? 3), dist)
}
