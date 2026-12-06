// Event production against js-yaml's and yaml's parse, each cell in a fresh process, interleaved, the order
// reversed every round (the package's method, `test/bench/competitors.ts`):
//   node --conditions=source test/scanner/bench.ts [rounds]           the table (median of rounds, ms per pass)
//   node --conditions=source test/scanner/bench.ts --cell <name> <input>   one cell: JSON samples
// Cells: `events` (every event, no value read), `events+values` (every scalar's value and anchor read, as a data
// parse must), `js-yaml` (`load`), `yaml` (`parse`), `yaml-cst` (yaml's `Parser`: its concrete syntax tree, the
// layer that corresponds to events). Inputs: the 49 corpus YAML documents, Stripe.

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { loadavg } from "node:os"
import { getHeapStatistics } from "node:v8"
import { fileURLToPath } from "node:url"
import { SCALAR_EVENT } from "../../src/scanner/event-state.ts"
import { createParser, nextEvent } from "../../src/scanner/parser.ts"
import { corpusYaml } from "../bench/corpus.ts"

const require = createRequire(import.meta.url)
const INPUTS: Record<string, () => string[]> = {
  corpus: () => corpusYaml().map((input) => input.text),
  stripe: () =>
    corpusYaml()
      .filter((input) => input.name === "oas-stripe_com.yaml")
      .map((input) => input.text),
}

const drain = (text: string): number => {
  const p = createParser(text)
  let count = 0
  while (nextEvent(p) !== 0) count++
  return count
}

const drainValues = (text: string): number => {
  const p = createParser(text)
  let length = 0
  for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) {
    if (kind === SCALAR_EVENT) length += p.value().length
    if (p.anchorStart !== -1) length += p.anchor()?.length ?? 0
  }
  return length
}

const CELLS: Record<string, () => (text: string) => unknown> = {
  events: () => drain,
  "events+values": () => drainValues,
  "js-yaml": () => (require("js-yaml") as { load: (text: string) => unknown }).load,
  yaml: () => (require("yaml") as { parse: (text: string) => unknown }).parse,
  "yaml-cst": () => {
    const { Parser } = require("yaml") as { Parser: new () => { parse: (text: string) => Iterable<unknown> } }
    return (text: string) => {
      let count = 0
      for (const _ of new Parser().parse(text)) count++
      return count
    }
  },
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

const cell = (name: string, input: string): void => {
  const run = (CELLS[name] as () => (text: string) => unknown)()
  const texts = (INPUTS[input] as () => string[])()
  const once = (): number => {
    const started = performance.now()
    for (const text of texts) run(text)
    return performance.now() - started
  }
  for (let i = 0; i < 3; i++) once()
  const samples: number[] = []
  const allocated: number[] = []
  for (let i = 0; i < 7; i++) {
    const before = getHeapStatistics().total_allocated_bytes
    samples.push(once())
    allocated.push(getHeapStatistics().total_allocated_bytes - before)
  }
  console.log(JSON.stringify({ samples, allocated: median(allocated) }))
}

const table = (rounds: number): void => {
  const self = fileURLToPath(import.meta.url)
  const cells = Object.keys(INPUTS).flatMap((input) => Object.keys(CELLS).map((name) => ({ name, input })))
  const results = new Map<string, { samples: number[]; allocated: number }>()
  for (let round = 0; round < rounds; round++) {
    for (const { name, input } of round % 2 === 0 ? cells : cells.toReversed()) {
      const out = execFileSync(process.execPath, ["--conditions=source", self, "--cell", name, input], {
        encoding: "utf8",
      })
      const result = JSON.parse(out) as { samples: number[]; allocated: number }
      const entry = results.get(`${input} ${name}`) ?? { samples: [], allocated: result.allocated }
      entry.samples.push(...result.samples)
      results.set(`${input} ${name}`, entry)
    }
  }
  console.log(
    `load ${loadavg()
      .map((load) => load.toFixed(1))
      .join(" ")}`,
  )
  console.log("| input | cell | median ms | min ms | allocated MB |\n|---|---|---|---|---|")
  for (const [key, entry] of results) {
    const [input, name] = key.split(" ")
    console.log(
      `| ${input} | ${name} | ${median(entry.samples).toFixed(1)} | ${Math.min(...entry.samples).toFixed(1)} | ${(entry.allocated / 1e6).toFixed(0)} |`,
    )
  }
}

if (import.meta.main) {
  if (process.argv[2] === "--cell") cell(process.argv[3] ?? "events", process.argv[4] ?? "corpus")
  else table(Number(process.argv[2] ?? 3))
}
