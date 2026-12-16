// A diagnostic as a result: numbers in its path kept, missing positions at 0, an unknown severity as an error.

import { describe, expect, it } from "vite-plus/test"
import { spectralResult } from "../../../src/vendors/spectral/results.ts"

describe("spectralResult", () => {
  it("fills what a diagnostic leaves out", () => {
    expect(spectralResult({ code: 7, message: "m", path: ["a", 1], severity: 9, range: { start: {} } })).toEqual({
      code: "7",
      message: "m",
      path: ["a", 1],
      severity: 0,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      tool: "spectral",
    })
    expect(spectralResult({ code: "c", message: "m", severity: 2 }).path).toEqual([])
  })
})
