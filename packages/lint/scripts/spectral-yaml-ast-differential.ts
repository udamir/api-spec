// The differential over files: `node --conditions=source scripts/spectral-yaml-ast-differential.ts [dir...]`
// (default: both corpora) compares each file's syntax tree with yaml-ast-parser's and its parse with the oracle's, and
// prints the counts.

import { readFileSync } from "node:fs"
import { firstDifference, newOutcome, oldOutcome } from "../test/parse/spectral-yaml/ast-oracle.ts"
import { CORPUS, listFiles, TEST_CORPUS } from "../test/parse/spectral-yaml/corpora.ts"
import { compareParse } from "../test/parse/spectral-yaml/differential.ts"

const limit = Number(process.env["LIMIT"] ?? Infinity)
let files = 0
let differing = 0
let throws = 0
const started = performance.now()
for (const dir of process.argv.length > 2 ? process.argv.slice(2) : [CORPUS, TEST_CORPUS]) {
  for (const file of listFiles(dir)) {
    const text = readFileSync(file, "utf8")
    files++
    const old = oldOutcome(text)
    if (old.lines[0]?.startsWith("throws")) throws++
    const tree = firstDifference(old, newOutcome(text))
    const parsed = tree === undefined ? compareParse(text, limit) : []
    if (tree !== undefined || parsed.length > 0) {
      differing++
      if (differing <= 30) console.log(`${file}: ${tree ?? parsed.join("; ")}`.slice(0, 1500))
    }
  }
}
console.log(
  `${files} files, ${differing} with differences, ${throws} where yaml-ast-parser throws (${((performance.now() - started) / 1000).toFixed(1)} s)`,
)
