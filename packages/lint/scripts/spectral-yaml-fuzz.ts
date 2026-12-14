// The differential fuzz of `test/parse/spectral-yaml/fuzz.ts` from the command line, for runs longer than the test's:
// prints the first inputs that differ and the counts.
//
//   node --conditions=source scripts/spectral-yaml-fuzz.ts [iterations=10000] [seed=1]

import { fuzz, seedTexts } from "../test/parse/spectral-yaml/fuzz.ts"

const iterations = Number(process.argv[2] ?? 10_000)
const started = performance.now()
const { differences, throws } = fuzz(iterations, Number(process.argv[3] ?? 1), seedTexts())
for (const difference of differences.slice(0, 10)) console.log(difference.slice(0, 1500))
console.log(
  `${iterations} inputs, ${differences.length} differences, ${throws} where yaml-ast-parser throws (${((performance.now() - started) / 1000).toFixed(1)} s)`,
)
