// The data differential of `parse` against yaml 2.9.1 and js-yaml 5.6.0 on the corpora (`../../test/parse/differential.ts`:
// per file, whether the data is equal and, when not, the first differing path).
//   node --conditions=source checks/parse-differential.ts [dir...]   (`pnpm parse:differential`; default: the reference and
//   the vendors' test corpus)
// Prints each difference; writes the counts per reader to `results/parse-differential.json`.

import { readFileSync } from "node:fs"
import { CORPUS, listFiles, TEST_CORPUS } from "../../test/corpora.ts"
import { compare, READERS } from "../../test/parse/differential.ts"
import { writeResult } from "../lib/results.ts"

const dirs = process.argv.length > 2 ? process.argv.slice(2) : [CORPUS, TEST_CORPUS]
const files = dirs.flatMap((dir) => listFiles(dir)).filter((file) => /\.ya?ml$/.test(file))
const readers = Object.entries(READERS).map(([reader, { ours, theirs }]) => {
  let differing = 0
  for (const file of files) {
    const difference = compare(ours, theirs, readFileSync(file, "utf8"))
    if (difference === undefined) continue
    differing++
    console.log(`${reader} ${file}: ${difference.slice(0, 200)}`)
  }
  console.log(`${reader}: ${differing} of ${files.length} files differ`)
  return { reader, differing }
})
writeResult("parse-differential", { files: files.length, readers })
