// Warm in-process lint of the corpus with one preset (for `--cpu-prof` and allocation profiles; roadmap stage P):
// the single-file documents linted once to warm up, then ROUNDS times; prints the median round.
//
//   node bench/checks/lint-corpus.ts <preset> [rounds=3] [aspec lint dist entry]

import { readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { slug, writeResults } from "../lib/results.ts"

const [preset = "aspec:all", roundsArg = "3", entryArg] = process.argv.slice(2)
const ENTRY = resolve(entryArg ?? join(import.meta.dirname, "../../dist/index.mjs"))
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(import.meta.dirname, "../../../../../speclint-poc/corpus/cache")
const { createLinter } = (await import(pathToFileURL(ENTRY).href)) as {
  createLinter: (options: Record<string, unknown>) => { lint(input: string): Promise<unknown[]> }
}
const linter = createLinter({ ruleset: preset, discover: false })
const files = readdirSync(CORPUS)
  .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
  .sort()
  .map((name) => join(CORPUS, name))
const rounds: number[] = []
let results = 0
for (let round = 0; round <= Number(roundsArg); round++) {
  const start = performance.now()
  results = 0
  for (const file of files) results += (await linter.lint(file)).length
  if (round > 0) rounds.push(performance.now() - start)
}
rounds.sort((a, b) => a - b)
writeResults(`lint-corpus-${slug(preset)}`, process.argv.slice(2), {
  documents: files.length,
  preset,
  results,
  roundsMs: rounds.map((ms) => Math.round(ms * 10) / 10),
})
console.log(
  `${preset}: ${files.length} documents, ${results} results, median ${rounds[rounds.length >> 1]?.toFixed(0)} ms per round`,
)
