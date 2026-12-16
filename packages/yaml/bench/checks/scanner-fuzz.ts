// The event parser's fuzz at scale (`../../test/scanner/fuzz.ts`: generated, mutated and random inputs; each gives a
// well-formed event stream or a `YamlSyntaxError` with a valid span), timed.
//   node --conditions=source checks/scanner-fuzz.ts [iterations] [seed]   (`pnpm scanner:fuzz`; default 100,000 and 1)
// Prints the first failures; writes `results/scanner-fuzz.json`.

import { fuzz, seedTexts } from "../../test/scanner/fuzz.ts"
import { rounded, writeResult } from "../lib/results.ts"

const iterations = Number(process.argv[2] ?? 100_000)
const seed = Number(process.argv[3] ?? 1)
const started = performance.now()
const failures = fuzz(iterations, seed, seedTexts())
const ms = performance.now() - started
for (const failure of failures.slice(0, 20)) console.log(failure.slice(0, 400))
console.log(`${iterations} inputs (seed ${seed}), ${failures.length} failures (${(ms / 1000).toFixed(1)} s)`)
writeResult("scanner-fuzz", {
  iterations,
  seed,
  failures: failures.length,
  microsecondsPerInput: rounded((ms * 1000) / iterations),
  examples: failures.slice(0, 20).map((failure) => failure.slice(0, 400)),
})
