// No depth limit and no super-linear cost in `parse`: every shape of the event parser's deep inputs (nesting, long
// scalars, anchor and alias chains) is read at 100,000 levels or entries (1,000,000 with ASPEC_LINT_FULL=1), and
// eight times the size takes at most 32 times as long (`expectLinear`; quadratic would be 64 times).

import { describe, expect, it } from "vite-plus/test"
import { parse } from "../../src/parse/index.ts"
import { EVENT_SHAPES } from "../scanner/deep.ts"
import { expectLinear } from "../timing.ts"

const LEVELS = process.env["ASPEC_LINT_FULL"] === "1" ? 1_000_000 : 100_000

const SHAPES: Record<string, (n: number) => string> = {
  ...EVENT_SHAPES,
  mergeChain: (n) =>
    `- &m0 {k0: 0}\n${Array.from({ length: n - 1 }, (_, i) => `- &m${i + 1} {<<: *m${i}, k${i + 1}: ${i + 1}}`).join("\n")}\n`,
}

/** The depth of the first item chain of `value`, without recursion. */
const depth = (value: unknown): number => {
  let levels = 0
  for (let node = value; typeof node === "object" && node !== null; levels++) {
    node = Array.isArray(node) ? node[0] : Object.values(node)[0]
  }
  return levels
}

describe("parse: deep and long inputs", () => {
  for (const [name, make] of Object.entries(SHAPES)) {
    if (name === "mergeChain" || name === "explicitKey") continue
    it(`${name}: ${LEVELS}`, () => {
      expect(() => parse(make(LEVELS), { merge: true })).not.toThrow()
    })

    it(`${name}: linear`, () => {
      expectLinear(
        name,
        (n) => {
          const text = make(n)
          return () => parse(text, { merge: true })
        },
        LEVELS / 80,
      )
    })
  }

  it(`nested flow sequences are ${LEVELS} levels deep`, () => {
    expect(depth(parse(`${"[".repeat(LEVELS)}x${"]".repeat(LEVELS)}`))).toBe(LEVELS)
  })

  it("nested explicit keys are collections as keys: an error at the first one, `Map` keys with `maps`", () => {
    const text = SHAPES["explicitKey"]?.(LEVELS) ?? ""
    expect(() => parse(text)).toThrow("a collection as a mapping key needs `maps: true`")
    let level = parse(text, { maps: true })
    let levels = 0
    while (level instanceof Map) {
      level = level.keys().next().value
      levels++
    }
    expect(levels).toBe(LEVELS)
  })

  it("merge chains are quadratic in their merged members only, as they must be (each mapping copies them)", () => {
    const data = parse(SHAPES["mergeChain"]?.(1000) ?? "", { merge: true }) as Record<string, number>[]
    expect(Object.keys(data[999] ?? {}).length).toBe(1000)
  })
})
