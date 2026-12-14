// `lowerCase` (graphql-eslint's `convertCase`) and `lowerWords` (kind names) against the `lodash.lowercase` 4.3.0
// graphql-eslint loads: GraphQL names, generated and edge cases, and every graphql-js kind.

import fc from "fast-check"
import { Kind } from "graphql"
import { describe, expect, it } from "vite-plus/test"
import { lowerWords } from "../../../../src/rules/native/graphql/names.ts"
import { lowerCase } from "../../../../src/rules/native/graphql/naming.ts"
import { lowercase, RUNS } from "../../../support/lodash-oracle.ts"

const NAMES = [
  "",
  "_",
  "__typename",
  "fooBar",
  "FooBar",
  "FOOBar",
  "FOO_BAR",
  "foo_bar",
  "foo__bar_",
  "HTTPServer2",
  "HTTPServer_v2",
  "aB1C",
  "a1st",
  "x2nd",
  "3rdParty",
  "E2E",
  "ABC",
  "A",
  "a",
  "Ab",
  "aBC",
  "ID",
  "userID",
  "getHTTPResponseCode",
  "v1_2_3",
  "_A_b_C_",
]

describe("lowerCase against lodash.lowercase", () => {
  it("on edge cases", () => {
    for (const name of NAMES) expect(lowerCase(name), name).toBe(lowercase(name))
  })

  it("on generated GraphQL names", () => {
    const units = "_0123456789aAbBzZyYxX".split("")
    const name = fc.oneof(
      fc.stringMatching(/^[_A-Za-z][_0-9A-Za-z]{0,15}$/),
      fc.string({ unit: fc.constantFrom(...units), maxLength: 16 }),
    )
    fc.assert(
      fc.property(name, (value) => {
        expect(lowerCase(value)).toBe(lowercase(value))
      }),
      { numRuns: RUNS, seed: 20261216 },
    )
  })
})

describe("lowerWords against lodash.lowercase", () => {
  it("on every graphql-js kind", () => {
    const kinds = Object.values(Kind)
    expect(kinds.length).toBeGreaterThan(40)
    for (const kind of kinds) {
      expect(lowerWords(kind), kind).toBe(lowercase(kind))
      const stem = kind.replace(/(Extension|Definition)$/, "")
      expect(lowerWords(stem), stem).toBe(lowercase(stem))
    }
  })
})
