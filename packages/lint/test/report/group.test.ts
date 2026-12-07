import { describe, expect, it } from "vite-plus/test"

import { result } from "./cases.ts"
import { groupBySource, highestSeverity, summary, summaryForSource } from "../../src/report/group.ts"

describe("groupBySource", () => {
  it("orders sources as the keys of a JavaScript object", () => {
    const sources = ["b", "4294967295", "a", "4294967294", "5", "05", "-1", "1.5", "0", "b", "__proto__", "constructor"]
    const results = sources.map((source) => result({ source }))
    const keys: Record<string, true> = Object.create(null) as Record<string, true>
    for (const source of sources) keys[source] = true
    expect(groupBySource(results).map((group) => group.source)).toEqual(Object.keys(keys))
    expect(groupBySource([result({ source: undefined })])).toEqual([])
  })
})

describe("summaries", () => {
  it("counts and pluralises", () => {
    const results = [result({ severity: 0 }), result({ severity: 1 }), result({ severity: 1 }), result({ severity: 3 })]
    expect(summaryForSource(results)).toBe("4 problems (1 error, 2 warnings, 0 infos, 1 hint)")
    expect(summary(groupBySource([result({ severity: 2 })]))).toBe("1 problem (0 errors, 0 warnings, 1 info, 0 hints)")
    expect(summary([])).toBeNull()
    expect(highestSeverity([])).toBe(3)
    expect(highestSeverity(results)).toBe(0)
  })
})
