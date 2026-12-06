// One cell of the parser comparison in a fresh process:
//   node --conditions=source test/bench/worker.ts <parser> <data|full|tree> <input> <iterations> <warm-up>
// prints one JSON line: the warm samples (ms per iteration), allocation per iteration (bytes, median), the GC share,
// the process's maximum RSS (bytes), or the error the parser threw.

import { getHeapStatistics } from "node:v8"
import { PerformanceObserver } from "node:perf_hooks"
import { inputNamed } from "./inputs.ts"
import { parserNamed } from "./parsers.ts"

const [parserName = "", capability = "data", inputName = "", iterationsText = "10", warmupText = "3"] =
  process.argv.slice(2)
const parser = parserNamed(parserName)
const run = parser[capability as "data" | "full" | "tree"]
if (run === undefined) throw new Error(`${parserName} has no ${capability}`)
const texts = inputNamed(inputName).texts()

let gcMs = 0
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) gcMs += entry.duration
}).observe({ entryTypes: ["gc"] })

const once = (): number => {
  const started = performance.now()
  for (const text of texts) run(text)
  return performance.now() - started
}

/** GC entries reach the observer in a later task: let them arrive. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

try {
  const warmup = Number(warmupText)
  for (let i = 0; i < warmup; i++) once()
  await settle()
  const samples: number[] = []
  const allocated: number[] = []
  gcMs = 0
  for (let i = 0; i < Number(iterationsText); i++) {
    const before = getHeapStatistics().total_allocated_bytes
    samples.push(once())
    allocated.push(getHeapStatistics().total_allocated_bytes - before)
  }
  await settle()
  const total = samples.reduce((a, b) => a + b, 0)
  console.log(
    JSON.stringify({
      samples,
      allocated: median(allocated),
      gc: gcMs / total,
      rss: process.resourceUsage().maxRSS * 1024,
    }),
  )
} catch (error) {
  console.log(
    JSON.stringify({ error: `${(error as Error).constructor.name}: ${(error as Error).message.slice(0, 120)}` }),
  )
}
