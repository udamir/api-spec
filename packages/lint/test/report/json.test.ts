import { describe, expect, it } from "vite-plus/test"
import { json } from "../../src/report/json.ts"
import { MIXED, range, result } from "./cases.ts"

describe("json", () => {
  it("writes the results with their members in a fixed order, the tool included", () => {
    const full = result("r", "m", 2, {
      suggest: ["x"],
      related: [{ path: ["a"], range: range(1, 1) }],
      from: { source: "s", path: [], range: range(0, 0) },
      onKey: true,
      canonical: "c",
      documentationUrl: "https://d",
      range: range(0, 0),
      path: ["p"],
      source: "/abs/s.yaml",
      tool: "t",
    })
    const parsed = JSON.parse(json([full])) as Record<string, unknown>[]
    expect(Object.keys(parsed[0] ?? {})).toEqual([
      "code",
      "tool",
      "severity",
      "message",
      "source",
      "path",
      "range",
      "documentationUrl",
      "canonical",
      "onKey",
      "from",
      "related",
      "suggest",
    ])
    expect(parsed[0]?.["source"]).toBe("/abs/s.yaml")
  })

  it("round-trips the results, ends with a line break and writes [] for none", () => {
    expect(JSON.parse(json(MIXED))).toEqual(MIXED)
    expect(json(MIXED).endsWith("}\n]\n")).toBe(true)
    expect(json([])).toBe("[]\n")
  })
})
