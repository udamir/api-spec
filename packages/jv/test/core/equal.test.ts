import fc from "fast-check"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { equal, ucs2length } from "../../src/core/equal.ts"

const require = createRequire(import.meta.url)
const ajvRequire = createRequire(require.resolve("ajv"))
const fastDeepEqual = ajvRequire("fast-deep-equal") as (a: unknown, b: unknown) => boolean
const ajvUcs2length = (require("ajv/dist/runtime/ucs2length") as { default: (str: string) => number }).default

/** `leaf` inside 100,000 levels of alternating arrays and objects. */
const nest = (leaf: unknown): unknown => {
  let value = leaf
  for (let i = 0; i < 100_000; i++) value = i % 2 === 0 ? [value] : { a: value }
  return value
}

describe("equal", () => {
  it("compares JSON values deeply", () => {
    expect(equal(1, 1)).toBe(true)
    expect(equal(0, -0)).toBe(true)
    expect(equal(Number.NaN, Number.NaN)).toBe(true)
    expect(equal(Number.NaN, 1)).toBe(false)
    expect(equal(1, "1")).toBe(false)
    expect(equal(null, {})).toBe(false)
    expect(equal({}, null)).toBe(false)
    expect(equal([1, [2, { a: 3 }]], [1, [2, { a: 3 }]])).toBe(true)
    expect(equal([1, 2], [1, 2, 3])).toBe(false)
    expect(equal([1, 2], [2, 1])).toBe(false)
    expect(equal({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true)
    expect(equal({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(equal({ a: undefined }, { b: undefined })).toBe(false)
    expect(equal({ a: { b: 1 } }, { a: { b: 2 } })).toBe(false)
    expect(equal([], {})).toBe(false)
    expect(equal({ 0: 1, length: 1 }, [1])).toBe(false)
    expect(equal(Object.create(null), Object.create(null))).toBe(true)
  })

  it("does not compare prototypes (known deviation from fast-deep-equal)", () => {
    expect(fastDeepEqual(Object.create(null), {})).toBe(false)
    expect(equal(Object.create(null), {})).toBe(true)
    expect(equal(Object.assign(Object.create(null) as object, { a: [1] }), { a: [1] })).toBe(true)
    expect(equal(Object.assign(Object.create(null) as object, { a: 1 }), { a: 2 })).toBe(false)
  })

  it("compares values nested 100,000 levels deep without a stack overflow", () => {
    expect(equal(nest(1), nest(1))).toBe(true)
    expect(equal(nest(1), nest(2))).toBe(false)
  })

  it("equals fast-deep-equal 3.1.3 on JSON values", () => {
    const json = fc.jsonValue({ maxDepth: 3 })
    fc.assert(
      fc.property(json, json, (a, b) => {
        expect(equal(a, b)).toBe(fastDeepEqual(a, b))
        expect(equal(a, structuredClone(a))).toBe(fastDeepEqual(a, structuredClone(a)))
      }),
      { seed: 20_240_601, numRuns: 400 },
    )
    const small = fc.letrec((tie) => ({
      value: fc.oneof(
        { depthSize: "small" },
        fc.constantFrom(0, 1, "a", null, true),
        fc.array(tie("value"), { maxLength: 2 }),
        fc.dictionary(fc.constantFrom("a", "b"), tie("value"), { maxKeys: 2, noNullPrototype: true }),
      ),
    })).value
    fc.assert(
      fc.property(small, small, (a, b) => {
        expect(equal(a, b)).toBe(fastDeepEqual(a, b))
      }),
      { seed: 7, numRuns: 400 },
    )
  })
})

describe("ucs2length", () => {
  it("counts code points: a surrogate pair once, a lone surrogate once", () => {
    expect(ucs2length("")).toBe(0)
    expect(ucs2length("abc")).toBe(3)
    expect(ucs2length("😀")).toBe(1)
    expect(ucs2length("a😀b")).toBe(3)
    expect(ucs2length("\ud83d")).toBe(1)
    expect(ucs2length("\ud83da")).toBe(2)
    expect(ucs2length("\ude00\ud83d")).toBe(2)
    expect(ucs2length("\ud83d\ud83d\ude00")).toBe(2)
    expect(ucs2length("\ud83d\ude00\ude00")).toBe(2)
    expect(ucs2length("😀😀")).toBe(2)
  })

  it("equals Ajv's ucs2length", () => {
    const unit = fc.oneof(
      fc.constantFrom("a", "\ud83d", "\ude00", "\udbff", "\udc00", "퟿", ""),
      fc.string({ maxLength: 1 }),
    )
    fc.assert(
      fc.property(fc.string({ unit, maxLength: 12 }), (text) => {
        expect(ucs2length(text)).toBe(ajvUcs2length(text))
      }),
      { seed: 3, numRuns: 400 },
    )
  })
})
