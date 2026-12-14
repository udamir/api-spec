// `escapeRegExp` (the casing separator) against lodash 4.18.1's `escapeRegExp` (the lodash Spectral loads): the
// separators of the rules and fixtures, every ASCII character, and generated strings.

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { casingRegExp, escapeRegExp } from "../../../../src/rules/spectral/core/casing.ts"
import { lodash, memberValues, RUNS } from "../../../support/lodash-oracle.ts"

const ASCII = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i))

describe("escapeRegExp against lodash's escapeRegExp", () => {
  it("on the casing separators of the rules and fixtures", () => {
    const separators = memberValues("char")
    expect(separators).toContain("-")
    for (const char of separators) expect(escapeRegExp(char), char).toBe(lodash.escapeRegExp(char))
  })

  it("on every ASCII character, alone and in text", () => {
    for (const char of ASCII) {
      expect(escapeRegExp(char)).toBe(lodash.escapeRegExp(char))
      expect(escapeRegExp(`a${char}b${char}`)).toBe(lodash.escapeRegExp(`a${char}b${char}`))
    }
    expect(escapeRegExp(ASCII.join(""))).toBe(lodash.escapeRegExp(ASCII.join("")))
    expect(escapeRegExp("")).toBe("")
  })

  it("on generated strings", () => {
    const text = fc.oneof(
      fc.string({ unit: fc.constantFrom(...ASCII), maxLength: 16 }),
      fc.string({ unit: "binary", maxLength: 12 }),
      fc.string({ unit: "grapheme", maxLength: 6 }),
    )
    fc.assert(
      fc.property(text, (value) => {
        expect(escapeRegExp(value)).toBe(lodash.escapeRegExp(value))
      }),
      { numRuns: RUNS, seed: 20261215 },
    )
  })

  it("keeps casing separators literal", () => {
    const regex = casingRegExp({ type: "macro", separator: { char: "]^" } })
    expect(regex.source).toContain("[\\]\\^]")
    expect(regex.test("A_B^C]D")).toBe(true)
    expect(regex.test("A_B\\C")).toBe(false)
  })
})
