// The ASCII collation against `Intl.Collator("en")` (ICU) on generated strings.

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { lazyCollator } from "../../src/core/collate.ts"
import { sign } from "../../src/core/order.ts"

const PRINTABLE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))
const NEAR = ["a", "A", "b", "B", "z", "Z", "0", "1", "9", "-", "_", " ", ".", "$", "~", "`", "^"]

const ascii = fc.oneof(
  fc.string({ unit: fc.constantFrom(...PRINTABLE), maxLength: 12 }),
  fc.string({ unit: fc.constantFrom(...NEAR), maxLength: 8 }),
  fc.string({ unit: fc.constantFrom("0", "1", "2", "9", "a", "A", "-"), maxLength: 10 }),
)
const any = fc.oneof(ascii, fc.string({ maxLength: 6 }), fc.string({ unit: "grapheme", maxLength: 4 }))

describe("lazyCollator", () => {
  const icu = new Intl.Collator("en")
  const mine = lazyCollator()

  it('orders like Intl.Collator("en")', () => {
    fc.assert(
      fc.property(ascii, ascii, (a, b) => {
        expect([a, b, sign(mine.compare(a, b))]).toEqual([a, b, sign(icu.compare(a, b))])
      }),
      { numRuns: 20_000, seed: 20261208 },
    )
    fc.assert(
      fc.property(any, any, (a, b) => {
        expect([a, b, sign(mine.compare(a, b))]).toEqual([a, b, sign(icu.compare(a, b))])
      }),
      { numRuns: 5_000, seed: 20261209 },
    )
  })

  it("covers digits, case and prefixes", () => {
    const pairs: [string, string][] = [
      ["a1", "a01"],
      ["00", "0"],
      ["x10", "x9"],
      ["a01b", "a1B"],
      ["rule-10", "rule-9"],
      ["ab", "abc"],
      ["aB", "Ab"],
      ["a\u0001b", "ab"],
      ["é", "e"],
    ]
    for (const [a, b] of pairs) {
      expect(sign(mine.compare(a, b))).toBe(sign(icu.compare(a, b)))
      expect(sign(mine.compare(b, a))).toBe(sign(icu.compare(b, a)))
    }
    expect(mine.compare("same", "same")).toBe(0)
  })

  it("orders strings with a long common prefix like Intl.Collator", () => {
    const tail = fc.string({ unit: fc.constantFrom("0", "1", "9", "a", "A", "b", "-", "/", "."), maxLength: 6 })
    const prefix = fc.constantFrom("", "/x/google/cloud/v1/", "a1", "a0", "item 12", "x01")
    fc.assert(
      fc.property(prefix, tail, tail, (p, a, b) => {
        expect([p + a, p + b, sign(mine.compare(p + a, p + b))]).toEqual([
          p + a,
          p + b,
          sign(icu.compare(p + a, p + b)),
        ])
      }),
      { numRuns: 20_000, seed: 20261206 },
    )
  })
})
