// Validation throughput, jv against Ajv: every example/default check of the corpus's OpenAPI documents (lib/corpus.ts)
// through the standalone-schema API and the document API (lib/validators.ts). Per process: the first pass (compile and
// validate, cold) and WARM_PASSES later passes (everything compiled). Writes results/throughput.json.
//
//   node throughput.ts            (BENCH_ROUNDS: rounds, default 7; ASPEC_LINT_CORPUS: the corpus)

import { cellsOf, corpusSummary } from "./lib/cells.ts"
import { environment, roundsOf, runCells, startLoad, versions, writeResult } from "./lib/runner.ts"

const WARM_PASSES = 5
const corpus = corpusSummary()
if (corpus === undefined) {
  process.stderr.write("no corpus (ASPEC_LINT_CORPUS): skipped\n")
} else {
  const date = new Date()
  const loadStart = startLoad()
  const rounds = roundsOf(7)
  const cells = runCells(cellsOf("throughput", [String(WARM_PASSES)]), rounds)
  writeResult("throughput", {
    bench: "throughput",
    environment: environment(date, loadStart),
    versions: versions(),
    config: { rounds, warmPasses: WARM_PASSES, corpus },
    cells,
  })
}
