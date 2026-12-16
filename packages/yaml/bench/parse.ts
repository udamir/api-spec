// `parse` against js-yaml's `load` and yaml's `parse`, each cell in a fresh process, interleaved, the order reversed
// every round (the package's method, `competitors.ts`):
//   node --conditions=source parse.ts [rounds] [--dist]          the table (`pnpm parse`; median of rounds, ms per pass)
//   node --conditions=source parse.ts --cell <name> <input>      one cell: JSON samples
// Cells: `parse` (`@api-spec/yaml`: from its build when `--dist` is given, the cells then run without the `source`
// condition; else the source), `events` (every event and value, the floor under `parse`: the event parser is an
// internal, imported from `../src/scanner/`), `js-yaml` (`load`), `yaml` (`parse`, no alias limit).
// Inputs: the 49 corpus YAML documents, Stripe. Each cell reports time, allocated bytes and the GC share. Writes
// `results/parse.json`.

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { loadavg } from "node:os"
import { PerformanceObserver } from "node:perf_hooks"
import { getHeapStatistics } from "node:v8"
import { fileURLToPath } from "node:url"
import { SCALAR_EVENT } from "../src/scanner/events/state.ts"
import { createParser, nextEvent } from "../src/scanner/events/parser.ts"
import { corpusYaml } from "../test/corpora.ts"
import { timingCells, writeResult } from "./lib/results.ts"

const require = createRequire(import.meta.url)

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

const CELLS: Record<string, () => Promise<Run>> = {
  parse: async () => {
    const { parse } = await import("@api-spec/yaml")
    return (text) => parse(text)
  },
  events: async () => events,
  "js-yaml": async () => (require("js-yaml") as { load: Run }).load,
  yaml: async () => {
    const { parse } = require("yaml") as { parse: (text: string, options: object) => unknown }
    return (text) => parse(text, { maxAliasCount: -1 })
  },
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
      const args = [...(dist ? [] : ["--conditions=source"]), self, "--cell", name, input]
      const result = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" })) as Result
      const entry = results.get(`${input} ${name}`) ?? { samples: [], allocated: result.allocated, gc: result.gc }
      entry.samples.push(...result.samples)
      results.set(`${input} ${name}`, entry)
    }
  }
  writeResult("parse", { method: { rounds, build: dist ? "dist" : "source" }, cells: timingCells(results) }, load)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const dist = args.includes("--dist")
  const rest = args.filter((arg) => arg !== "--dist")
  if (rest[0] === "--cell") await cell(rest[1] ?? "parse", rest[2] ?? "corpus")
  else table(Number(rest[0] ?? 3), dist)
}
