// Import and startup time: a fresh Node process that imports nothing, `@api-spec/jv`, `@api-spec/jv/examples`, or
// Ajv with its draft 4 and 2020-12 builds and ajv-formats (lib/startup-worker.ts). Per sample: the import time inside
// the process and the wall time of the whole process. Needs no corpus. Writes results/startup.json.
//
//   node startup.ts               (BENCH_ROUNDS: rounds, default 21)

import { environment, roundsOf, runCells, startLoad, versions, writeResult } from "./lib/runner.ts"

const TARGETS = ["none", "jv", "jv-examples", "ajv"] as const

const date = new Date()
const loadStart = startLoad()
const rounds = roundsOf(21)
const cells = runCells(
  TARGETS.map((target) => ({ id: target, args: ["lib/startup-worker.ts", target] })),
  rounds,
)
writeResult("startup", {
  bench: "startup",
  environment: environment(date, loadStart),
  versions: versions(),
  config: { rounds },
  cells,
})
