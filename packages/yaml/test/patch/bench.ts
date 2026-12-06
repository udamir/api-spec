// `patch` against aspec's CLI's `editYaml` (yaml 2.9.1's document model, frozen in `packages/cli/test/support/editOracle.ts`) on edit
// workloads, each cell in a fresh process, interleaved, the order reversed every round (the package's method):
//   node --conditions=source test/patch/bench.ts [rounds]               the table (median of rounds, ms per pass)
//   node --conditions=source test/patch/bench.ts --cell <name> <input>  one cell: JSON samples
// Inputs: `fixtures` (the CLI's 29 YAML fixtures, the size of its authored files: three edits each and every mapping
// in sorted key order, as `migrate` edits a migration), `corpus` (the 49 corpus YAML documents, one edit each),
// `stripe` (one edit). Cells: `patch` (`{ quote: "single" }`, the CLI's styles), `editYaml` (the CLI's), `floor`
// (`parseDocument` with comments and `stringify` of its data: the design's target for one edit).

import { execFileSync } from "node:child_process"
import { loadavg } from "node:os"
import { PerformanceObserver } from "node:perf_hooks"
import { getHeapStatistics } from "node:v8"
import { fileURLToPath } from "node:url"
import { corpusYaml } from "../bench/corpus.ts"
import { cliFixtures } from "../document/cli-differential-inputs.ts"
import type { CliEdit, Plan } from "./cli.ts"
import { planner } from "./edits.ts"

interface Work {
  readonly text: string
  readonly edits: readonly CliEdit[]
  readonly ordered: boolean
}

const escape = (key: string): string => key.replaceAll("~", "~0").replaceAll("/", "~1")

/** A leaf's pointer and its parent mapping's: the last member of the first mapping on the way down. */
const leaf = (data: unknown): [string, string] => {
  let pointer = ""
  let parent = ""
  let node = data
  while (typeof node === "object" && node !== null) {
    const keys = Array.isArray(node) ? node.map((_, i) => String(i)) : Object.keys(node)
    const key = keys.at(-1)
    if (key === undefined) break
    parent = pointer
    pointer = `${pointer}/${escape(key)}`
    node = (node as Record<string, unknown>)[key]
  }
  return [pointer, parent]
}

const work = async (text: string, many: boolean, ordered: boolean): Promise<Work> => {
  const { parse } = await import("../../src/parse/index.ts")
  const [pointer, parent] = leaf(parse(text, { duplicateKeys: "first" }))
  const edits: CliEdit[] = [{ op: "set", pointer, value: "changed" }]
  if (many) edits.push({ op: "insert", pointer: `${parent}/x-added`, value: { type: "string" } })
  if (many && parent !== "") edits.push({ op: "delete", pointer })
  return { text, edits, ordered }
}

const INPUTS: Record<string, () => Promise<Work[]>> = {
  fixtures: async () => await Promise.all(cliFixtures().map(async ([, text]) => await work(text, true, true))),
  corpus: async () => await Promise.all(corpusYaml().map(async (input) => await work(input.text, false, false))),
  stripe: async () =>
    await Promise.all(
      corpusYaml()
        .filter((input) => input.name === "oas-stripe_com.yaml")
        .map(async (input) => await work(input.text, false, false)),
    ),
}

type Run = (work: Work) => unknown

const sorted = (value: object): readonly string[] => Object.keys(value).toSorted()

const CELLS: Record<string, () => Promise<Run>> = {
  patch: async () => {
    const { patch } = await import("../../src/patch/index.ts")
    const { pathOf } = await import("./cli.ts")
    return ({ text, edits, ordered }) => {
      const list = edits.map((edit) => ({ ...edit, path: pathOf(edit.pointer) }))
      return patch(text, list, ordered ? { quote: "single", keys: sorted } : { quote: "single" })
    }
  },
  editYaml: async () => {
    const editYaml = await (await import("./cli.ts")).loadEditYaml()
    const plan: (value: unknown) => Plan = planner(false)
    return ({ text, edits, ordered }) => editYaml(text, edits, ordered ? plan : undefined)
  },
  floor: async () => {
    const { parseDocument } = await import("../../src/document/index.ts")
    const { stringify } = await import("../../src/emit/stringify.ts")
    return ({ text }) => {
      const document = parseDocument(text, { comments: true, jsonModel: true })
      return stringify(document.data, { quote: "single", comments: document.comments })
    }
  },
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

const cell = async (name: string, input: string): Promise<void> => {
  const run = await (CELLS[name] as () => Promise<Run>)()
  const works = await (INPUTS[input] as () => Promise<Work[]>)()
  const once = (): number => {
    const started = performance.now()
    for (const item of works) run(item)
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
  if (args[0] === "--cell") await cell(args[1] ?? "patch", args[2] ?? "fixtures")
  else table(Number(args[0] ?? 3), args.slice(1))
}
