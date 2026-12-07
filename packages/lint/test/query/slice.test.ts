import { describe, expect, it } from "vite-plus/test"
import { sliceMatches } from "../../src/query/slice.ts"
import type { SliceSpec } from "../../src/query/types.ts"

const spec = (start: number, end: number, step: number, rule: SliceSpec["rule"]): SliceSpec => ({
  start,
  end,
  step,
  rule,
  lengthAt: -1,
})
const selected = (s: SliceSpec, length: number): number[] =>
  Array.from({ length }, (_, i) => i).filter((i) => sliceMatches(s, i, length))

describe("sliceMatches", () => {
  it("follows nimma's index test", () => {
    expect(selected(spec(1, Number.POSITIVE_INFINITY, 1, "nimma"), 4)).toEqual([1, 2, 3])
    expect(selected(spec(0, 2, 1, "nimma"), 4)).toEqual([0, 1])
    expect(selected(spec(1, Number.POSITIVE_INFINITY, 2, "nimma"), 6)).toEqual([1, 3, 5])
    // nimma: past `start`, an index matches only when `i % step === start`
    expect(selected(spec(3, Number.POSITIVE_INFINITY, 2, "nimma"), 8)).toEqual([3])
    expect(selected(spec(-2, Number.POSITIVE_INFINITY, 1, "nimma"), 4)).toEqual([2, 3])
    expect(selected(spec(0, -1, 1, "nimma"), 4)).toEqual([0, 1, 2])
    expect(selected(spec(-4, Number.POSITIVE_INFINITY, 2, "nimma"), 4)).toEqual([0, 2])
    expect(selected(spec(0, 4, -1, "nimma"), 4)).toEqual([0, 1, 2, 3])
  })

  it("follows jsonpath-plus' slices", () => {
    expect(selected(spec(3, Number.POSITIVE_INFINITY, 2, "standard"), 8)).toEqual([3, 5, 7])
    expect(selected(spec(-2, Number.POSITIVE_INFINITY, 1, "standard"), 4)).toEqual([2, 3])
    expect(selected(spec(0, 0, 0, "standard"), 3)).toEqual([0, 1, 2])
    expect(selected(spec(0, 3, -1, "standard"), 3)).toEqual([])
  })
})
