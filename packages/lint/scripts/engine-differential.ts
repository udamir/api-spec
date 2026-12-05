// Engine differential (design chapter 16 §16.8.3, stage T0): the corpus linted in one process with one ruleset under
// `engine: "model"` and `engine: "tree"`; every result must be identical (the v1 native rules on the tree engine's walk
// through the v1 adapter give the model crawl's results).
//
//   node --conditions=source scripts/engine-differential.ts [ruleset=aspec:all] [filter]
//
// FAST_LINT_CORPUS: the corpus directory (default ../speclint-poc/corpus/cache next to the monorepo).

import { existsSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { createLinter } from "@aspec/lint-library"

const CORPUS = process.env["FAST_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
const [ruleset = "aspec:all", filterArg] = process.argv.slice(2)
const FILTER = filterArg === undefined ? undefined : new RegExp(filterArg)

const main = async (): Promise<number> => {
  if (!existsSync(CORPUS)) {
    console.log(`engine differential skipped: no corpus at ${CORPUS}`)
    return 0
  }
  const files = readdirSync(CORPUS)
    .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name) && (FILTER === undefined || FILTER.test(name)))
    .sort()
    .map((name) => join(CORPUS, name))
  const model = createLinter({ ruleset, discover: false, engine: "model" })
  const tree = createLinter({ ruleset, discover: false, engine: "tree" })
  let results = 0
  let failures = 0
  for (const file of files) {
    const expected = (await model.lint(file)).map((result) => JSON.stringify(result))
    const got = (await tree.lint(file)).map((result) => JSON.stringify(result))
    results += expected.length
    if (expected.length === got.length && expected.every((line, i) => line === got[i])) continue
    failures++
    const seen = new Set(got)
    const wanted = new Set(expected)
    console.log(`${file}: model ${expected.length}, tree ${got.length}`)
    for (const line of expected.filter((e) => !seen.has(e)).slice(0, 3)) console.log(`  - ${line}`)
    for (const line of got.filter((g) => !wanted.has(g)).slice(0, 3)) console.log(`  + ${line}`)
  }
  console.log(
    `engine differential ${ruleset}: ${files.length} documents, ${results} results, ${failures} with differences`,
  )
  return failures
}

process.exitCode = (await main()) > 0 ? 1 : 0
