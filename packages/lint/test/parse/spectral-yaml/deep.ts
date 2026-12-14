// Deep and long documents: `node --conditions=source test/parse/spectral-yaml/deep.ts [levels...]` parses each shape
// (flow sequences, flow maps, compact block sequences, explicit keys, an anchor chain) at each depth with the adapters'
// `parseYaml` and locates the deepest path, printing the time; the same with yaml-ast-parser's `load` shows where it
// stops (RangeError).

import { createRequire } from "node:module"
import { parse } from "../../../src/parse/spectral-yaml/document.ts"

const require = createRequire(import.meta.url)
const old = require("@stoplight/yaml-ast-parser") as { load: (text: string, options: object) => unknown }

export const SHAPES: Record<string, (levels: number) => string> = {
  flowSeq: (n) => `${"[".repeat(n)}x${"]".repeat(n)}`,
  flowMap: (n) => `${"{a: ".repeat(n)}x${"}".repeat(n)}`,
  blockSeq: (n) => `${"- ".repeat(n)}x\n`,
  explicitKey: (n) => `${"? ".repeat(n)}x\n`,
  anchorChain: (n) =>
    `a0: &a0 x\n${Array.from({ length: n - 1 }, (_, i) => `a${i + 1}: &a${i + 1} [*a${i}]`).join("\n")}\n`,
  wideMap: (n) => Array.from({ length: n }, (_, i) => `k${i}: v${i}`).join("\n"),
  wideSeq: (n) => `[${Array.from({ length: n }, (_, i) => i).join(", ")}]`,
}

/**
 * Merges that each take every key before them: the data itself grows quadratically (each map holds all earlier
 * keys), as with every parser that applies merge keys; not a scale shape.
 */
export const mergeChain = (n: number): string =>
  `a0: &a0 {k: 0}\n${Array.from({ length: n - 1 }, (_, i) => `a${i + 1}: &a${i + 1} {<<: *a${i}, k${i + 1}: ${i + 1}}`).join("\n")}\n`

export const deepest = (data: unknown): (string | number)[] => {
  const path: (string | number)[] = []
  let value = data
  while (typeof value === "object" && value !== null) {
    const keys = Object.keys(value)
    if (keys.length === 0) break
    const key = Array.isArray(value) ? 0 : (keys[0] as string)
    path.push(key)
    value = Reflect.get(value, key)
  }
  return path
}

if (import.meta.main) {
  const levels = process.argv.slice(2).map(Number)
  for (const [name, make] of Object.entries(SHAPES)) {
    for (const n of levels.length > 0 ? levels : [1000, 10_000, 100_000, 1_000_000]) {
      const text = make(n)
      const started = performance.now()
      let result: string
      try {
        const doc = parse(text)
        const path = deepest(doc.data)
        const span = doc.locate(path, false)
        result = `ok, depth ${path.length}, ${doc.diagnostics.length} diagnostics, deepest at offset ${span?.start}`
      } catch (error) {
        result = `${(error as Error).constructor.name}: ${(error as Error).message}`
      }
      const ms = performance.now() - started
      let before: string
      try {
        old.load(text, { ignoreDuplicateKeys: true })
        before = "ok"
      } catch (error) {
        before = (error as Error).constructor.name
      }
      console.log(`${name} ${n}: ${ms.toFixed(0)} ms ${result} | yaml-ast-parser: ${before}`)
    }
  }
}
