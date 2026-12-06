// No depth limit and no super-linear cost in the event parser: every shape produces its events at 100,000 levels
// or entries (1,000,000 with FAST_LINT_FULL=1), and eight times the size takes at most 32 times as long (the best
// of three runs each; quadratic would be 64 times).

import { describe, expect, it } from "vite-plus/test"
import { drain, EVENT_SHAPES } from "./deep.ts"

const LEVELS = process.env["FAST_LINT_FULL"] === "1" ? 1_000_000 : 100_000

const timed = (text: string): number => {
  let best = Infinity
  for (let run = 0; run < 3; run++) {
    const started = performance.now()
    drain(text)
    best = Math.min(best, performance.now() - started)
  }
  return best
}

describe("event parser: deep and long inputs", () => {
  for (const [name, make] of Object.entries(EVENT_SHAPES)) {
    it(`${name}: ${LEVELS}`, () => {
      expect(drain(make(LEVELS))).toBeGreaterThan(3)
    })

    it(`${name}: linear`, () => {
      const small = timed(make(LEVELS / 80))
      const large = timed(make(LEVELS / 10))
      expect(large).toBeLessThan(Math.max(small, 1) * 32)
    })
  }
})
