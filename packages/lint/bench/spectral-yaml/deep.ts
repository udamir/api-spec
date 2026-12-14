// Deep and long documents: parses each shape of `test/parse/spectral-yaml/deep.ts` (flow sequences, flow maps,
// compact block sequences, explicit keys, an anchor chain, wide maps and sequences) at each depth with the loader of
// `src/parse/spectral-yaml/` and locates the deepest path, timing it; the same with yaml-ast-parser's `load` shows
// where it stops (RangeError). Results: `results/spectral-yaml-deep.json`.
//
//   node --conditions=source bench/spectral-yaml/deep.ts [levels...]   (default 1000 10000 100000 1000000)

import { createRequire } from "node:module"
import { parse } from "../../src/parse/spectral-yaml/document.ts"
import { deepest, SHAPES } from "../../test/parse/spectral-yaml/deep.ts"
import { writeResults } from "../results.ts"

const require = createRequire(import.meta.url)
const old = require("@stoplight/yaml-ast-parser") as { load: (text: string, options: object) => unknown }

const args = process.argv.slice(2)
const levels = args.length > 0 ? args.map(Number) : [1000, 10_000, 100_000, 1_000_000]
const rows: { shape: string; levels: number; ms: number; outcome: string; yamlAstParser: string }[] = []
for (const [shape, make] of Object.entries(SHAPES)) {
  for (const n of levels) {
    const text = make(n)
    const started = performance.now()
    let outcome: string
    try {
      const doc = parse(text)
      const path = deepest(doc.data)
      const span = doc.locate(path, false)
      outcome = `ok, depth ${path.length}, ${doc.diagnostics.length} diagnostics, deepest at offset ${span?.start}`
    } catch (error) {
      outcome = `${(error as Error).constructor.name}: ${(error as Error).message}`
    }
    const ms = performance.now() - started
    let before: string
    try {
      old.load(text, { ignoreDuplicateKeys: true })
      before = "ok"
    } catch (error) {
      before = (error as Error).constructor.name
    }
    rows.push({ shape, levels: n, ms: Math.round(ms), outcome, yamlAstParser: before })
    console.log(`${shape} ${n}: ${ms.toFixed(0)} ms ${outcome} | yaml-ast-parser: ${before}`)
  }
}
writeResults("spectral-yaml-deep", args, { rows })
