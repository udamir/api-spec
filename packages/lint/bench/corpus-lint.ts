// Warm per-document lint time from `dist` (run `pnpm build` first): one linter (`spectral:oas` or
// `spectral:asyncapi` by format, every rule of the built-in rulesets as configured), every single-file document of
// the corpus linted once to warm up, then ROUNDS more times; prints the total per round (median) and the median and
// 90th percentile per document of the warm rounds.
//
// Usage: node bench/corpus-lint.ts [corpus directory] [rounds] [fast-lint dist entry]

import { readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { writeResults } from "./results.ts"

const CORPUS = process.argv[2] ?? process.env["FAST_LINT_CORPUS"] ?? "../speclint-poc/corpus/cache"
const ROUNDS = Number(process.argv[3] ?? 5)
const ENTRY = resolve(process.argv[4] ?? join(import.meta.dirname, "../dist/index.mjs"))

interface Linter {
  lint(input: string): Promise<unknown>
}
const { createLinter } = (await import(pathToFileURL(ENTRY).href)) as {
  createLinter: (options: Record<string, unknown>) => Linter
}

const files = readdirSync(CORPUS)
  .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
  .sort()
  .map((name) => join(CORPUS, name))

const percentile = (values: readonly number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0
}

const linter = createLinter({})
const perDocument = new Map<string, number[]>()
const totals: number[] = []
for (let round = 0; round <= ROUNDS; round++) {
  const start = performance.now()
  for (const file of files) {
    const t = performance.now()
    await linter.lint(file)
    if (round > 0) perDocument.set(file, [...(perDocument.get(file) ?? []), performance.now() - t])
  }
  if (round > 0) totals.push(performance.now() - start)
}
const medians = [...perDocument.values()].map((times) => percentile(times, 0.5))
writeResults("corpus-lint", process.argv.slice(2), {
  documents: files.length,
  perDocumentMedianMs: Math.round(percentile(medians, 0.5) * 100) / 100,
  perDocumentP90Ms: Math.round(percentile(medians, 0.9) * 100) / 100,
  roundMs: Math.round(percentile(totals, 0.5)),
  rounds: ROUNDS,
})
console.log(
  `${files.length} documents, ${ROUNDS} warm rounds: ${percentile(totals, 0.5).toFixed(0)} ms per round; ` +
    `per document median ${percentile(medians, 0.5).toFixed(2)} ms, p90 ${percentile(medians, 0.9).toFixed(2)} ms`,
)
