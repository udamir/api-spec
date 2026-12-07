import { describe, expect, it } from "vite-plus/test"
import { itemAt } from "../../src/core/array.ts"
import { AspecLintError, errorMessage, isFunctionOptionsError } from "../../src/core/errors.ts"
import { defineRule } from "../../src/core/rule.ts"
import { codePointCompare, compareRanges, numericCollator, sign, textCollator } from "../../src/core/order.ts"
import { EMPTY_RANGE, LineMap, lineStarts, range } from "../../src/core/range.ts"
import { isSeverityValue, SEVERITY, severityName, toSeverity } from "../../src/core/severity.ts"
import { expectLinear } from "../support/timing.ts"

describe("errors", () => {
  it("carries a code", () => {
    const error = new AspecLintError("internal", "boom", { cause: 1 })
    expect(error.code).toBe("internal")
    expect(error.name).toBe("AspecLintError")
    expect(errorMessage(error)).toBe("boom")
    expect(errorMessage(42)).toBe("42")
  })

  it("recognises function option errors by shape", () => {
    const error = Object.assign(new Error("bad"), { code: "invalid-function-options", path: ["functionOptions"] })
    expect(isFunctionOptionsError(error)).toBe(true)
    expect(isFunctionOptionsError(Object.assign(new Error("bad"), { code: "invalid-function-options" }))).toBe(false)
    expect(isFunctionOptionsError(Object.assign(new Error("bad"), { code: "other", path: [] }))).toBe(false)
    expect(isFunctionOptionsError({ code: "invalid-function-options", path: [] })).toBe(false)
  })
})

describe("ordering", () => {
  it("compares by code point and collators", () => {
    expect(codePointCompare("B", "a")).toBe(-1)
    expect(codePointCompare("a", "B")).toBe(1)
    expect(codePointCompare("a", "a")).toBe(0)
    expect(sign(textCollator.compare("a", "B"))).toBe(-1)
    expect(sign(numericCollator.compare("rule-10", "rule-9"))).toBe(1)
    expect(sign(0)).toBe(0)
    expect(compareRanges(range(0, 1, 0, 2), range(0, 1, 0, 3))).toBeLessThan(0)
    expect(compareRanges(range(1, 0, 1, 0), range(0, 5, 0, 6))).toBeGreaterThan(0)
  })
})

describe("ranges", () => {
  it("finds line starts for every line ending", () => {
    expect(lineStarts("a\nb\r\nc\rd")).toEqual([0, 2, 5, 7])
    expect(lineStarts("")).toEqual([0])
    expect(lineStarts("a\n\rb")).toEqual([0, 2, 3])
    expect(lineStarts("a\r")).toEqual([0, 2])
    expect(lineStarts("a\nb\r\nc\rd", "lf")).toEqual([0, 2, 5])
    expect(lineStarts("", "lf")).toEqual([0])
  })

  it("finds line starts in linear time", () => {
    // 2,000,000 LF and 1,000,000 CRLF lines against an eighth of them
    expectLinear(
      "lineStarts",
      (lines) => {
        const lf = "{\n".repeat(lines)
        const crlf = "{\r\n".repeat(lines / 2)
        return () => {
          expect(lineStarts(lf)).toHaveLength(lines + 1)
          expect(lineStarts(lf, "lf")).toHaveLength(lines + 1)
          expect(lineStarts(crlf)).toHaveLength(lines / 2 + 1)
        }
      },
      250_000,
    )
  })

  it("keeps the line ending convention of the map", () => {
    expect(new LineMap("a\r\nb\rc\nd").starts).toEqual([0, 3, 5, 7])
    const yaml = new LineMap("a\r\nb\rc\nd", "lf")
    expect(yaml.starts).toEqual([0, 3, 7])
    expect(yaml.position(6)).toEqual({ line: 1, character: 3 })
  })

  it("maps offsets to positions lazily", () => {
    const map = new LineMap("ab\ncd\n")
    expect(map.position(0)).toEqual({ line: 0, character: 0 })
    expect(map.position(4)).toEqual({ line: 1, character: 1 })
    expect(map.range(3, 6)).toEqual(range(1, 0, 2, 0))
    expect(map.lineCount).toBe(3)
    expect(EMPTY_RANGE.start.line).toBe(0)
  })
})

describe("severity", () => {
  it("reads Spectral severity values", () => {
    expect(toSeverity("error")).toBe(SEVERITY.error)
    expect(toSeverity("off")).toBe(-1)
    expect(toSeverity(true)).toBe(1)
    expect(toSeverity(false)).toBe(-1)
    expect(toSeverity(2)).toBe(2)
    expect(toSeverity(7)).toBe(1)
    expect(toSeverity("loud", 0)).toBe(0)
    expect(toSeverity(null)).toBe(1)
    expect(isSeverityValue("hint")).toBe(true)
    expect(isSeverityValue(true)).toBe(true)
    expect(isSeverityValue(-1)).toBe(true)
    expect(isSeverityValue(9)).toBe(false)
    expect(isSeverityValue("x")).toBe(false)
    expect(isSeverityValue({})).toBe(false)
    expect(severityName(3)).toBe("hint")
  })
})

describe("itemAt", () => {
  it("returns items inside the bounds and throws outside", () => {
    expect(itemAt([1, 2], 1)).toBe(2)
    expect(() => itemAt([1], 1)).toThrow(RangeError)
    expect(() => itemAt([1], -1)).toThrow(RangeError)
  })
})

describe("defineRule", () => {
  it("returns the definition as given", () => {
    const rule = { id: "r", severity: "warn" as const }
    expect(defineRule(rule)).toBe(rule)
  })
})
