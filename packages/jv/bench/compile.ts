// Compile time, jv against Ajv: every schema of the corpus's example/default checks (lib/corpus.ts) prepared without
// validating, through the standalone-schema API (`prepare` / `ajv.compile`) and the document API (`nodeAt` /
// `ajv.getSchema`), one fresh process per sample. Writes results/compile.json.
//
//   node compile.ts               (BENCH_ROUNDS: rounds, default 7; ASPEC_LINT_CORPUS: the corpus)

import { cellsOf, corpusSummary } from "./lib/cells.ts"
import { environment, roundsOf, runCells, startLoad, versions, writeResult } from "./lib/runner.ts"

const corpus = corpusSummary()
if (corpus === undefined) {
  process.stderr.write("no corpus (ASPEC_LINT_CORPUS): skipped\n")
} else {
  const date = new Date()
  const loadStart = startLoad()
  const rounds = roundsOf(7)
  const cells = runCells(cellsOf("compile"), rounds)
  writeResult("compile", {
    bench: "compile",
    environment: environment(date, loadStart),
    versions: versions(),
    config: { rounds, corpus },
    cells,
  })
}
