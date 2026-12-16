import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { expectLinear } from "../timing.ts"
import { equal } from "../../src/core/equal.ts"
import { canonicalKey, duplicatePair } from "../../src/keywords/unique.ts"

/** Ajv's pairwise search, the reference. */
const reference = (data: readonly unknown[]): readonly [number, number] | null => {
  for (let i = data.length; i--;) for (let j = i; j--;) if (equal(data[i], data[j])) return [i, j]
  return null
}

const json = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: "small" },
    fc.constantFrom(0, -0, 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "", "0", "1", "a", true, false, null),
    fc.array(tie("value"), { maxLength: 3 }),
    fc.dictionary(fc.constantFrom("a", "b", "c"), tie("value"), { maxKeys: 3 }),
  ),
})).value

describe("uniqueItems duplicate search", () => {
  it("finds Ajv's pair on long arrays of JSON values", () => {
    fc.assert(
      fc.property(fc.array(json, { minLength: 64, maxLength: 120 }), (data) => {
        expect(duplicatePair(data)).toEqual(reference(data))
      }),
      { numRuns: 300 },
    )
  })

  it("keys values equal exactly when equal says so", () => {
    fc.assert(
      fc.property(json, json, (a, b) => {
        expect(canonicalKey(a) === canonicalKey(b)).toBe(equal(a, b))
      }),
      { numRuns: 2000 },
    )
  })

  it("orders object keys, keys null-prototype objects as plain ones and falls back for other values", () => {
    expect(canonicalKey({ b: 1, a: [2] })).toBe(canonicalKey({ a: [2], b: 1 }))
    expect(canonicalKey(Object.assign(Object.create(null) as object, { a: 1 }))).toBe(canonicalKey({ a: 1 }))
    expect(canonicalKey(new Date(0))).toBeUndefined()
    expect(canonicalKey({ a: undefined })).toBeUndefined()
    expect(canonicalKey([() => 1])).toBeUndefined()
    const odd = Object.setPrototypeOf([1], null) as unknown[]
    expect(canonicalKey(odd)).toBeUndefined()
    const long = Array.from({ length: 70 }, (_, i) => ({ i }))
    expect(duplicatePair([...long, { i: 3 }, new Date(0)])).toEqual(reference([...long, { i: 3 }, new Date(0)]))
    expect(duplicatePair(long)).toBeNull()
    expect(duplicatePair([1, 2, 1])).toEqual([2, 0])
  })

  it("is linear on a long array", () => {
    // 200,000 values against 25,000
    expectLinear(
      "duplicatePair",
      (length) => {
        const data = [...Array.from({ length }, (_, i) => `v${i}`), "v7"]
        return () => expect(duplicatePair(data)).toEqual([length, 7])
      },
      25_000,
    )
  })
})
