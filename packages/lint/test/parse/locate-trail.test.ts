// The locators continue each lookup from the nodes of the segments the last path shares: any order of lookups gives
// what a fresh document gives for each path.

import type { JsonPath } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { parseDocument } from "../../src/parse/document.ts"

const YAML = `a:
  b: &x
    c: 1
    d: [1, {e: 2}]
  f:
    <<: *x
    g: ~
  h:
  "0": zero
list:
  - {k: 1}
  - [2, 3]
`

const JSON_TEXT =
  '{"a": {"b": {"c": 1, "d": [1, {"e": 2}]}, "b2": {"c": 3}, "a": 4}, "list": [{"k": 1}, [2, 3]], "0": 0}'

const PATHS: JsonPath[] = [
  [],
  ["a"],
  ["a", "b"],
  ["a", "b", "c"],
  ["a", "b", "d", 1, "e"],
  ["a", "b", "d", "1", "e"],
  ["a", "b", "missing", "deeper"],
  ["a", "f", "c"],
  ["a", "f", "g", "x"],
  ["a", "h", "x"],
  ["a", "0"],
  ["a", 0],
  ["list", 1, 0],
  ["list", "1", "5"],
  ["list", 0, "k"],
  ["b2", "c"],
  ["a", "b2", "c"],
  ["nothing"],
]

/** A deterministic shuffle (mulberry32). */
const shuffled = <T>(items: readonly T[], seed: number): T[] => {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[out[i], out[j]] = [out[j] as T, out[i] as T]
  }
  return out
}

const cases = [
  { name: "YAML", text: YAML, source: "/a.yaml", referenced: false },
  { name: "JSON read as YAML", text: JSON_TEXT, source: "/a.json", referenced: false },
  { name: "JSON", text: JSON_TEXT, source: "/a.json", referenced: true },
]

/** What a document that has located nothing before gives for a path. */
const fresh = (input: (typeof cases)[number], path: JsonPath, closest: boolean): unknown[] => {
  const document = parseDocument(input.text, input.source, { referenced: input.referenced })
  return [document.locate(path, closest), document.locateKey?.(path, closest)]
}

describe("locator trails", () => {
  for (const { name, text, source, referenced } of cases)
    it(`locate any sequence of paths as a fresh document does (${name})`, () => {
      for (let seed = 1; seed <= 30; seed++) {
        const document = parseDocument(text, source, { referenced })
        for (const path of shuffled([...PATHS, ...PATHS], seed))
          for (const closest of [true, false])
            expect([path, closest, document.locate(path, closest), document.locateKey?.(path, closest)]).toEqual([
              path,
              closest,
              ...fresh({ name, text, source, referenced }, path, closest),
            ])
      }
    })
})
