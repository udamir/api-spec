// Walk floor (design chapter 16 §16.5.7): one corpus round of the walk with no rule work, in one process per kernel.
// `tree`: the tree engine's walk of the documents with an empty rule list (kind tree, states, frames, memo and scope,
// no visitor); `json-crawl`: the same walk with json-crawl 1.3.0 as the kernel (`scripts/json-crawl-kernel.ts`, TR-04's
// comparison). The documents are parsed and bundled once, before the timed rounds; the first round warms up.
//
//   node --conditions=source bench/walk-floor.ts <tree|json-crawl> [rounds=10]
//
// Prints `<engine> <median ms> <min ms> <documents> <rounds>`. FAST_LINT_CORPUS: the corpus directory.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseDocument } from "../src/parse/index.ts"
import type { TreeRule } from "../src/core/index.ts"
import { runTree, Sink } from "../src/engine/tree/index.ts"
import { builtinTree, type EngineTree } from "../src/kinds/index.ts"
import { detectFormats, treeKey } from "../src/model/index.ts"
import { bundle } from "../src/resolve/index.ts"
import { slug, writeResults } from "./results.ts"

const CORPUS = process.env["FAST_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
const [engine = "tree", roundsArg = "10"] = process.argv.slice(2)
const ROUNDS = Number(roundsArg)

interface Unit {
  readonly data: unknown
  readonly tree: EngineTree | undefined
}

const load = async (file: string): Promise<Unit> => {
  const document = parseDocument(readFileSync(file, "utf8"), file)
  const bundled = await bundle(document, {
    readFile: () => Promise.reject(new Error("no file is read")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })
  const data = bundled.document.data
  return { data, tree: builtinTree(treeKey(detectFormats(data))) }
}

const NO_RULES: readonly TreeRule[] = []
// loaded only in the `json-crawl` process, so the tree process runs no json-crawl code
const jsonCrawl = engine === "json-crawl" ? await import("../scripts/json-crawl-kernel.ts") : undefined

const round = (units: readonly Unit[]): number => {
  const start = performance.now()
  for (const unit of units) {
    if (jsonCrawl !== undefined && unit.tree !== undefined)
      jsonCrawl.jsonCrawlWalk({
        rules: NO_RULES,
        tree: unit.tree,
        root: unit.data,
        sink: new Sink(),
        sinkTree: "model-raw",
      })
    else runTree({ rules: NO_RULES, tree: unit.tree, root: unit.data, sink: new Sink(), sinkTree: "model-raw" })
  }
  return performance.now() - start
}

if (!existsSync(CORPUS)) {
  console.log(`walk floor skipped: no corpus at ${CORPUS}`)
} else {
  const files = readdirSync(CORPUS)
    .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
    .sort()
    .map((name) => join(CORPUS, name))
  const units: Unit[] = []
  for (const file of files) units.push(await load(file))
  round(units)
  const times: number[] = []
  for (let i = 0; i < ROUNDS; i++) times.push(round(units))
  times.sort((a, b) => a - b)
  const median = times[times.length >> 1] ?? Number.NaN
  writeResults(`walk-floor-${slug(engine)}`, process.argv.slice(2), {
    documents: units.length,
    engine,
    medianMs: Math.round(median * 10) / 10,
    minMs: Math.round((times[0] ?? Number.NaN) * 10) / 10,
    rounds: ROUNDS,
  })
  console.log(`${engine} ${median.toFixed(1)} ${(times[0] ?? Number.NaN).toFixed(1)} ${units.length} ${ROUNDS}`)
}
