// No depth limit and no super-linear cost: every deep, long or wide shape parses (data, diagnostics, the deepest
// location) at 100,000 levels (1,000,000 with FAST_LINT_FULL=1), and eight times the size takes at most 32 times
// as long (the best of three runs each: linear with room for garbage collection of the larger heap and for noise on a loaded machine; quadratic would be 64 times).

import { describe, expect, it } from "vite-plus/test"
import { parse } from "../src/document.ts"
import { AliasCycleError } from "../src/walk.ts"
import { deepest, SHAPES } from "./deep.ts"

const LEVELS = process.env["FAST_LINT_FULL"] === "1" ? 1_000_000 : 100_000

const timed = (text: string): number => {
  let best = Infinity
  for (let run = 0; run < 3; run++) {
    const started = performance.now()
    const doc = parse(text)
    expect(doc.locate(deepest(doc.data), false)).toBeDefined()
    best = Math.min(best, performance.now() - started)
  }
  return best
}

/** Found by the fuzz: `*c` names an alias node that carries an anchor and leads back into its own expansion. */
const CYCLE = "&a \n!foo: \n  .nan: &a \n    - &c *a\n  Null: \n    - \n      - *a\n    - *c\n2001-12-14: -x\n"

describe("deep and long documents", () => {
  for (const [name, make] of Object.entries(SHAPES)) {
    it(`${name}: ${LEVELS} levels`, () => {
      const doc = parse(make(LEVELS))
      expect(doc.errors.filter((error) => !error.isWarning)).toEqual([])
      expect(doc.depth).toBeGreaterThanOrEqual(name.startsWith("wide") ? 1 : name === "explicitKey" ? 0 : LEVELS - 1)
      expect(doc.locate(deepest(doc.data), true)).toBeDefined()
    })
    it(`${name}: linear time`, () => {
      const n = 20_000
      const small = Math.max(timed(make(n)), 5)
      expect(timed(make(8 * n))).toBeLessThan(32 * small)
    })
  }

  it("a 10 MB plain, quoted and block scalar", () => {
    const text = "x".repeat(10_000_000)
    for (const doc of [`a: ${text}\n`, `a: "${text}"\n`, `a: |\n  ${text}\n`]) {
      expect((parse(doc).data as { a: string }).a.length).toBeGreaterThanOrEqual(10_000_000)
    }
  })

  it("an alias that expands into itself stops with a RangeError", () => {
    expect(() => parse(CYCLE)).toThrow(AliasCycleError)
    expect(() => parse(CYCLE)).toThrow(RangeError)
  })
})
