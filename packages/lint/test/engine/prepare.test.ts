import { range, type LintResult } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { compareResults, fingerprint, prepareResults } from "../../src/engine/prepare.ts"

const result = (extra: Partial<LintResult> = {}): LintResult => ({
  code: "c",
  message: "m",
  path: [],
  severity: 1,
  range: range(1, 0, 1, 1),
  ...extra,
})

describe("fingerprint", () => {
  it("tells results apart by code, source, path, range and message, not by severity", () => {
    const base = fingerprint(result())
    for (const other of [
      result({ code: "d" }),
      result({ source: "/a.yaml" }),
      result({ path: ["a"] }),
      result({ range: range(1, 0, 1, 2) }),
      result({ range: range(2, 0, 2, 1) }),
      result({ message: "n" }),
    ])
      expect(fingerprint(other)).not.toBe(base)
    expect(fingerprint(result({ severity: 0 }))).toBe(base)
    expect(fingerprint(result({ path: ["a", 0] }))).toBe(fingerprint(result({ path: ["a", "0"] })))
  })
})

describe("compareResults", () => {
  it("orders by source (none first), range, code, message, path and severity, strings by code point", () => {
    const ordered = [
      result({ code: "z" }),
      result({ source: "/B.yaml" }),
      result({ source: "/a.yaml", range: range(0, 5, 0, 6) }),
      result({ source: "/a.yaml", range: range(1, 0, 1, 1), code: "Z" }),
      result({ source: "/a.yaml", range: range(1, 0, 1, 1), code: "a", message: "M" }),
      result({ source: "/a.yaml", range: range(1, 0, 1, 1), code: "a", message: "m", path: ["a"] }),
      result({ source: "/a.yaml", range: range(1, 0, 1, 1), code: "a", message: "m", path: ["a", "b"] }),
      result({ source: "/a.yaml", range: range(1, 0, 1, 1), code: "a", message: "m", path: ["b"], severity: 0 }),
      result({ source: "/a.yaml", range: range(1, 0, 1, 1), code: "a", message: "m", path: ["b"], severity: 2 }),
      result({ source: "/ä.yaml" }),
    ]
    expect(ordered.toReversed().sort(compareResults)).toEqual(ordered)
  })
})

describe("prepareResults", () => {
  it("keeps the first of identical results and sorts the rest", () => {
    const first = result({ path: ["a"], severity: 0 })
    const repeat = result({ path: ["a"], severity: 2 })
    const other = result({ path: ["a"], message: "n" })
    const earlier = result({ range: range(0, 0, 0, 1) })
    const out = prepareResults([first, other, repeat, earlier])
    expect(out).toEqual([earlier, first, other])
    expect(out[1]).toBe(first)
  })

  it("is the same for every input order", () => {
    const input = ["b", "a", "c", "a", "b"].flatMap((code, index) => [
      result({ code, range: range(index % 2, 0, index % 2, 1) }),
      result({ code, source: `/${code}.yaml` }),
    ])
    const expected = prepareResults(input)
    expect(prepareResults(input.toReversed())).toEqual(expected)
    expect(expected).toHaveLength(6)
  })
})
