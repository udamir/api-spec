// Walk floor (design chapter 16 §16.5.7): one corpus round of the walk with no rule work, in one process per engine.
// `model`: the model crawl (`buildModel(...).visit` with a no-op visitor: every node materialized, indexed and
// memoized, as the native dispatch crawls today); `tree`: the tree engine's walk of the same documents with an empty
// rule list (kind tree, states, frames, memo and scope, no visitor); `json-crawl`: the same walk with json-crawl 1.3.0
// as the kernel (`scripts/json-crawl-kernel.ts`, TR-04's comparison). The documents are parsed and bundled once, before
// the timed rounds; the first round warms up.
//
//   node --conditions=source bench/walk-floor.ts <model|tree|json-crawl> [rounds=10]
//
// Prints `<engine> <median ms> <min ms> <documents> <rounds>`. FAST_LINT_CORPUS: the corpus directory.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseDocument } from "@aspec/lint-adapters"
import type { TreeRule } from "@aspec/lint-core"
import { runTree, Sink } from "@aspec/lint-engine/tree"
import { builtinTree, type KindTree } from "@aspec/lint-kinds"
import { buildModel, detectFormats, treeKey } from "@aspec/lint-model"
import { bundle } from "@aspec/lint-resolver"

const CORPUS = process.env["FAST_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
const [engine = "tree", roundsArg = "10"] = process.argv.slice(2)
const ROUNDS = Number(roundsArg)

interface Unit {
  readonly data: unknown
  readonly formats: ReturnType<typeof detectFormats>
  readonly tree: KindTree | undefined
}

const load = async (file: string): Promise<Unit> => {
  const document = parseDocument(readFileSync(file, "utf8"), file)
  const bundled = await bundle(document, {
    readFile: () => Promise.reject(new Error("no file is read")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })
  const data = bundled.document.data
  const formats = detectFormats(data)
  return { data, formats, tree: builtinTree(treeKey(formats)) }
}

const NO_RULES: readonly TreeRule[] = []
// loaded only in the `json-crawl` process, so the other engines' processes run no json-crawl code
const jsonCrawl = engine === "json-crawl" ? await import("../scripts/json-crawl-kernel.ts") : undefined
const noop = (): void => {}

const round = (units: readonly Unit[]): number => {
  const start = performance.now()
  for (const unit of units) {
    if (engine === "model") buildModel(unit.data, unit.formats).visit(noop)
    else if (jsonCrawl !== undefined && unit.tree !== undefined)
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
  console.log(`${engine} ${median.toFixed(1)} ${(times[0] ?? Number.NaN).toFixed(1)} ${units.length} ${ROUNDS}`)
}
