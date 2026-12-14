// `escapeHtml` (the `<%- %>` delimiter of the `html` format) against lodash 4.18.1's `escape` (the lodash Spectral
// loads): every ASCII character, entity-like text and generated strings.

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { escapeHtml } from "../../src/report/html.ts"
import { lodash, RUNS } from "../support/lodash-oracle.ts"

const ASCII = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i))

describe("escapeHtml against lodash's escape", () => {
  it("on every ASCII character and on entity-like text", () => {
    for (const char of ASCII) expect(escapeHtml(`x${char}y`)).toBe(lodash.escape(`x${char}y`))
    for (const text of ["", "&amp;", "&&lt;", "<a href=\"x\">'b'</a>", "`=", "a > b && c < d", "😀&é"])
      expect(escapeHtml(text), text).toBe(lodash.escape(text))
  })

  it("on generated strings", () => {
    const text = fc.oneof(
      fc.string({ unit: fc.constantFrom(...ASCII), maxLength: 16 }),
      fc.string({ unit: fc.constantFrom("&", "<", ">", '"', "'", "`", "a", ";", "#"), maxLength: 12 }),
      fc.string({ unit: "binary", maxLength: 12 }),
    )
    fc.assert(
      fc.property(text, (value) => {
        expect(escapeHtml(value)).toBe(lodash.escape(value))
      }),
      { numRuns: RUNS, seed: 20261217 },
    )
  })
})
