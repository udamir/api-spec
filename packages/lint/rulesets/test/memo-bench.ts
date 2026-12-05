// Memoization bench: the built-in rulesets (every rule on) on the corpus, one variant per process:
//   node --conditions=source packages/rulesets/test/memo-bench.ts memo|plain
// `plain` strips `memoKey` from every function (no memoization). Prints the lint time of each pass over the corpus
// (bundle and lint; parsing excluded) and the memo hits.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { LintStats } from "@aspec/lint-engine"
import { builtinFor, CORPUS, corpusDocuments, engineRun } from "./corpus.ts"

const variant = process.argv[2] === "plain" ? "plain" : "memo"
const documents = corpusDocuments().map((name) => ({
  name,
  source: join(CORPUS, name),
  text: readFileSync(join(CORPUS, name), "utf8"),
}))

for (let pass = 1; pass <= 3; pass++) {
  const stats: LintStats = { visited: 0, replayed: 0, calls: 0, memoHits: 0, modelNodes: 0, resolved: false }
  const start = performance.now()
  let results = 0
  for (const { name, source, text } of documents) {
    results += (await engineRun(builtinFor(name, variant === "memo"), text, source, stats)).length
  }
  const seconds = ((performance.now() - start) / 1000).toFixed(2)
  console.log(
    `${variant} pass ${pass}: ${documents.length} documents, ${results} results, ${seconds} s, ${stats.calls} calls, ${stats.memoHits} memo hits`,
  )
}
