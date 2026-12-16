import { describe, expect, it } from "vite-plus/test"
import { groupBySource, highestSeverity, messageLines, ruleLabel, summary } from "../../src/report/group.ts"
import { result } from "./cases.ts"

describe("group", () => {
  it("groups by source in order of first appearance, keeping the order given", () => {
    const a1 = result("r", "1", 0, { source: "b" })
    const b1 = result("r", "2", 0, { source: "a" })
    const a2 = result("r", "3", 0, { source: "b" })
    const none = result("r", "4", 0)
    expect(groupBySource([a1, b1, none, a2])).toEqual([
      { source: "b", results: [a1, a2] },
      { source: "a", results: [b1] },
      { source: undefined, results: [none] },
    ])
  })

  it("labels a tool's rule as tool/code", () => {
    expect(ruleLabel(result("r", "m", 0))).toBe("r")
    expect(ruleLabel(result("r", "m", 0, { tool: "t" }))).toBe("t/r")
  })

  it("counts problems with singular and plural words", () => {
    expect(summary([result("r", "m", 1)])).toBe("1 problem (0 errors, 1 warning, 0 infos, 0 hints)")
    const many = [result("r", "m", 0), result("r", "m", 2), result("r", "m", 3), result("r", "m", 3)]
    expect(summary(many)).toBe("4 problems (1 error, 0 warnings, 1 info, 2 hints)")
    expect(highestSeverity(many)).toBe(0)
    expect(highestSeverity([result("r", "m", 3)])).toBe(3)
  })

  it("splits messages at LF, CRLF and CR", () => {
    expect(messageLines("a\nb\r\nc\rd")).toEqual(["a", "b", "c", "d"])
  })
})
