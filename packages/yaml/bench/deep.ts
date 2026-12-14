// Depth and size of the event parser: the time to produce every event of each deep, long or wide shape (the tests'
// shapes, `../test/scanner/deep.ts`) at each size, in one process. It measures an internal (the event parser).
//   node --conditions=source deep.ts [levels...]   (`pnpm deep`; default 10,000, 100,000 and 1,000,000)
// Writes `results/deep.json`.

import { drain, EVENT_SHAPES } from "../test/scanner/deep.ts"
import { rounded, writeResult } from "./lib/results.ts"

const args = process.argv.slice(2).map(Number)
const sizes = args.length > 0 ? args : [10_000, 100_000, 1_000_000]
const rows = Object.entries(EVENT_SHAPES).flatMap(([shape, make]) =>
  sizes.map((size) => {
    const text = make(size)
    const started = performance.now()
    try {
      drain(text)
      return { shape, size, ms: rounded(performance.now() - started), error: null }
    } catch (error) {
      return { shape, size, ms: null, error: (error as Error).message.slice(0, 60) }
    }
  }),
)
for (const row of rows) console.log(`${row.shape.padEnd(16)} ${row.size}: ${row.error ?? `${row.ms} ms`}`)
writeResult("deep", { rows })
