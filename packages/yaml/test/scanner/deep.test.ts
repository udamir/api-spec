// No depth limit and no super-linear cost in the event parser: every shape produces its events at 100,000 levels
// or entries (1,000,000 with ASPEC_LINT_FULL=1), and eight times the size takes at most 32 times as long
// (`expectLinear`; quadratic would be 64 times).

import { describe, expect, it } from "vite-plus/test"
import { expectLinear } from "../timing.ts"
import { drain, EVENT_SHAPES } from "./deep.ts"

const LEVELS = process.env["ASPEC_LINT_FULL"] === "1" ? 1_000_000 : 100_000

describe("event parser: deep and long inputs", () => {
  for (const [name, make] of Object.entries(EVENT_SHAPES)) {
    it(`${name}: ${LEVELS}`, () => {
      expect(drain(make(LEVELS))).toBeGreaterThan(3)
    })

    it(`${name}: linear`, () => {
      expectLinear(
        name,
        (n) => {
          const text = make(n)
          return () => drain(text)
        },
        LEVELS / 80,
      )
    })
  }
})
