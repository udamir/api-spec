import { range, type LintResult } from "../../src/core/index.ts"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compareResults, fingerprint, prepareResults, RANGED } from "../../src/engine/prepare.ts"

const require = createRequire(import.meta.url)
const utils = join(dirname(require.resolve("@stoplight/spectral-core")), "runner", "utils")
const spectral = require(join(utils, "results.js")) as { prepareResults: (results: LintResult[]) => LintResult[] }

/** A deterministic pseudo-random generator (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const pick = <T>(next: () => number, items: readonly T[]): T => items[Math.floor(next() * items.length)] as T

const results = (seed: number, count: number): LintResult[] => {
  const next = random(seed)
  const out: LintResult[] = []
  for (let i = 0; i < count; i++) {
    const source = pick(next, [undefined, "/a.yaml", "/b.yaml", "/B.yaml", "/ä.yaml"])
    out.push({
      code: pick(next, ["rule-2", "rule-10", "Rule-1", "parser", "a"]),
      message: pick(next, ["m", "n", "M"]),
      path: pick(next, [[], ["a"], ["a", 0], ["a", "0"], ["b", "x"], ["B"]]),
      severity: pick(next, [0, 1, 2, 3] as const),
      ...(source === undefined ? {} : { source }),
      range: range(pick(next, [0, 1, 2]), pick(next, [0, 4, 10]), 3, pick(next, [0, 1])),
    })
  }
  return out
}

const at = (line: number): LintResult => ({
  code: "c",
  message: "m",
  path: [],
  severity: 1,
  range: range(line, 0, line, 1),
})

/** De-duplication by the fingerprint set and the sort by `compareResults`, as before the sort keys. */
const reference = (input: readonly LintResult[]): LintResult[] => {
  const seen = new Set<string>()
  return input.filter((result) => !seen.has(fingerprint(result)) && seen.add(fingerprint(result))).sort(compareResults)
}

describe("prepareResults", () => {
  it("de-duplicates and sorts as spectral-core does", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const input = results(seed, 60)
      expect(prepareResults(input)).toEqual(spectral.prepareResults(input.map((r) => ({ ...r }))))
    }
  })

  it("uses the range in the fingerprint of a root result", () => {
    expect(fingerprint(at(1))).not.toBe(fingerprint(at(2)))
    expect(prepareResults([at(2), at(1), at(1)])).toEqual([at(1), at(2)])
  })

  it("sorts and de-duplicates as the fingerprint set and compareResults do", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed)
      const input = results(seed, 200).map((result) => ({
        ...result,
        // codes and sources the collators find equal although they differ, numbers by value, text outside ASCII
        code: pick(next, ["rule01", "rule1", "rule-10", "Rule-1", "ä", "a"]),
        ...(next() < 0.2 ? {} : { source: pick(next, ["/a.yaml", "/A.yaml", "/ä.yaml", "/a.yaml"]) }),
      }))
      for (const result of input) if (next() < 0.1) RANGED.add(result)
      const expected = reference(input)
      const actual = prepareResults(input)
      expect(actual.length).toBe(expected.length)
      actual.forEach((result, index) => expect(result).toBe(expected[index]))
    }
  })

  it("keeps the first of results with the same fingerprint and results whose messages differ", () => {
    const first = { ...at(1), path: ["a"] }
    const second = { ...at(2), path: ["a"] }
    const other = { ...at(1), path: ["a"], message: "n" }
    expect(prepareResults([first, other, second])).toEqual([first, other])
    expect(prepareResults([second, first])[0]).toBe(second)
  })
})
