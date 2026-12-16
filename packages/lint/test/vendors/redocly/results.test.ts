// A problem as a result: what a problem leaves out is filled (no location, no line or column, no end), its `from`
// location and suggestions are kept.

import { describe, expect, it } from "vite-plus/test"
import { redoclyResult } from "../../../src/vendors/redocly/results.ts"

describe("redoclyResult", () => {
  it("fills what a problem leaves out", () => {
    expect(redoclyResult({ ruleId: "r", message: "m", severity: "warn", suggest: [] }, () => undefined)).toEqual({
      code: "r",
      message: "m",
      path: [],
      severity: 1,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      tool: "redocly",
    })
  })

  it("keeps the source, the place, the key flag, the reference and the suggestions", () => {
    const location = { source: { absoluteRef: "/a.yaml" }, pointer: "#/info", reportOnKey: true }
    const from = { source: { absoluteRef: "/b.yaml" }, pointer: "#/x", reportOnKey: true }
    const lineCol = (place: unknown) =>
      place === from ? { start: { line: 3 } } : { start: { line: 2, col: 3 }, end: { line: 2, col: 7 } }
    const problem = { ruleId: "r", message: "m", severity: "error", location: [location], from, suggest: ["s"] }
    expect(redoclyResult(problem, lineCol)).toEqual({
      code: "r",
      message: "m",
      path: ["info"],
      severity: 0,
      source: "/a.yaml",
      range: { start: { line: 1, character: 2 }, end: { line: 1, character: 6 } },
      onKey: true,
      from: {
        source: "/b.yaml",
        path: ["x"],
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
        onKey: true,
      },
      suggest: ["s"],
      tool: "redocly",
    })
    const bare = redoclyResult({ ruleId: "r", message: "m", location: [{}], from: {} }, () => ({ start: {} }))
    expect(bare.from).toEqual({ path: [], range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } })
  })
})
