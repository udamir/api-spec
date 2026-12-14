// Differential test on generated texts (fast-check) and the corpus `$ref`s: `pointerToPath` must return the path, or
// throw the URIError, of `pointerToPath` of @stoplight/json 3.21.7.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import * as fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { pointerToPath } from "../../src/examples/json.ts"

const require = createRequire(import.meta.url)
const stoplight = require("@stoplight/json") as { pointerToPath: (pointer: string) => unknown }
const { parse: parseYaml } = require("@stoplight/yaml")

const RUNS = Number(process.env["FAST_LINT_RUNS"] ?? (process.env["FAST_LINT_FULL"] === "1" ? 50000 : 5000))
const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"

/** Pieces of pointer texts: separators, tilde escapes, valid and broken percent-escapes, other characters. */
const PIECES = [
  "#", "/", "~", "~0", "~1", "~2", "%", "%25", "%2F", "%2f", "%7E", "%7e0", "%7E1", "%41", "%C3", "%A9", "%E0", "%A4",
  "%A8", "%F0", "%9F", "%98", "%80", "%ED", "%A0", "%FF", "%c0", "%00", "%4", "%G1", "%%", "%20", "a", "0", "é", "😀",
  " ", "?", "x.yaml",
] // prettier-ignore

const outcome = (decode: (pointer: string) => unknown, pointer: string): unknown => {
  try {
    return decode(pointer)
  } catch (error) {
    return error instanceof URIError ? `URIError: ${error.message}` : error
  }
}

const expectSame = (pointer: string): void => {
  expect(outcome(pointerToPath, pointer)).toEqual(outcome(stoplight.pointerToPath, pointer))
}

const refsOf = (value: unknown, refs: Set<string>): void => {
  if (Array.isArray(value)) for (const item of value) refsOf(item, refs)
  else if (typeof value === "object" && value !== null)
    for (const [key, item] of Object.entries(value)) {
      if (key === "$ref" && typeof item === "string") refs.add(item)
      refsOf(item, refs)
    }
}

const corpus = (): string[] => (existsSync(CORPUS) ? readdirSync(CORPUS).filter((f) => /\.(json|ya?ml)$/.test(f)) : [])

describe("pointerToPath against @stoplight/json 3.21.7", () => {
  it("decodes generated pointer texts alike", () => {
    const text = fc.array(fc.constantFrom(...PIECES), { maxLength: 8 }).map((pieces) => pieces.join(""))
    const pointer = fc.tuple(fc.constantFrom("#/", "#", "/", ""), text).map(([head, tail]) => head + tail)
    fc.assert(fc.property(pointer, expectSame), { numRuns: RUNS, seed: 42 })
  })

  it("decodes generated strings alike", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 12 }), (tail) => {
        expectSame(`#/${tail}`)
        expectSame(`#${tail}`)
      }),
      { numRuns: RUNS, seed: 7 },
    )
  })

  it.skipIf(corpus().length === 0)("decodes every $ref of the corpus alike", () => {
    const refs = new Set<string>()
    for (const file of corpus()) {
      const text = readFileSync(join(CORPUS, file), "utf8")
      refsOf(file.endsWith(".json") ? JSON.parse(text) : parseYaml(text), refs)
    }
    for (const ref of refs) expectSame(ref)
  })
})
