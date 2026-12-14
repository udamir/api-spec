// Memoization bench: the built-in rulesets (every rule on) on the corpus, one variant per process:
//   node --conditions=source bench/memo.ts memo|plain
// `plain` strips `memoKey` from every function (no memoization). Prints the lint time of each pass over the corpus
// (bundle and lint; parsing excluded) and the memo hits.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { LintStats } from "../src/engine/index.ts"
import { builtinFor, CORPUS, corpusDocuments, engineRun } from "../test/rules/corpus.ts"
import { writeResults } from "./results.ts"

const variant = process.argv[2] === "plain" ? "plain" : "memo"
const documents = corpusDocuments().map((name) => ({
  name,
  source: join(CORPUS, name),
  text: readFileSync(join(CORPUS, name), "utf8"),
}))

const passes: { calls: number; memoHits: number; ms: number; results: number }[] = []
for (let pass = 1; pass <= 3; pass++) {
  const stats: LintStats = { visited: 0, replayed: 0, calls: 0, memoHits: 0, resolved: false }
  const start = performance.now()
  let results = 0
  for (const { name, source, text } of documents) {
    results += (await engineRun(builtinFor(name, variant === "memo"), text, source, stats)).length
  }
  const ms = performance.now() - start
  passes.push({ calls: stats.calls, memoHits: stats.memoHits, ms: Math.round(ms), results })
  const seconds = (ms / 1000).toFixed(2)
  console.log(
    `${variant} pass ${pass}: ${documents.length} documents, ${results} results, ${seconds} s, ${stats.calls} calls, ${stats.memoHits} memo hits`,
  )
}
writeResults(`memo-${variant}`, process.argv.slice(2), { documents: documents.length, passes })
