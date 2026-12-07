import { describe, expect, it } from "vite-plus/test"
import { groupByPointer, withPointers } from "../../src/linter/results.ts"
import { countResults, resultsUnder, summarize } from "../../src/linter/summary.ts"
import type { Result } from "../../src/linter/types.ts"

const RANGE = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }

const result = (code: string, path: string[], severity: 0 | 1 | 2 | 3 = 1): Result =>
  withPointers([{ code, message: code, path, severity, range: RANGE }])[0] as Result

const GET = ["paths", "/pets", "get"]
const POST = ["paths", "/pets", "post"]

describe("withPointers and groupByPointer", () => {
  it("adds the pointer of the path and groups by it", () => {
    const results = [result("a", [...GET, "tags"]), result("b", [...GET, "tags"]), result("c", [])]
    expect(results.map((r) => r.pointer)).toEqual(["/paths/~1pets/get/tags", "/paths/~1pets/get/tags", ""])
    const groups = groupByPointer(results)
    expect([...groups.keys()]).toEqual(["/paths/~1pets/get/tags", ""])
    expect(groups.get("/paths/~1pets/get/tags")?.map((r) => r.code)).toEqual(["a", "b"])
  })
})

describe("countResults", () => {
  it("counts by severity and by rule, rule codes as own members", () => {
    const counts = countResults([
      result("x", [], 0),
      result("x", [], 1),
      result("__proto__", [], 2),
      result("y", [], 3),
    ])
    expect(counts.total).toBe(4)
    expect(counts.bySeverity).toEqual({ error: 1, warn: 1, info: 1, hint: 1 })
    expect(Object.hasOwn(counts.byRule, "__proto__")).toBe(true)
    expect(counts.byRule["x"]).toBe(2)
  })
})

describe("summarize", () => {
  const results = [
    result("op", [...GET, "responses", "200"], 0),
    result("op", POST),
    result("schema", ["components", "schemas", "Pet"], 2),
    result("info", ["info"]),
    result("root", []),
  ]

  it("counts each result for the entry with the longest pointer prefix", () => {
    const summary = summarize(results, {
      pets: ["/paths/~1pets"],
      get: ["/paths/~1pets/get", "/components/schemas/Pet"],
      empty: ["/nothing"],
      again: ["/paths/~1pets/get"],
    })
    expect(summary.document.total).toBe(5)
    expect(summary.entries["get"]).toEqual({
      total: 2,
      bySeverity: { error: 1, warn: 0, info: 1, hint: 0 },
      byRule: { op: 1, schema: 1 },
    })
    expect(summary.entries["pets"]?.total).toBe(1)
    expect(summary.entries["empty"]?.total).toBe(0)
    expect(summary.entries["again"]?.total).toBe(0)
    expect(summary.outside.total).toBe(2)
    expect(summary.outsideResults.map((r) => r.code)).toEqual(["info", "root"])
  })

  it("an entry at the root takes every result", () => {
    expect(summarize(results, { all: [""] }).entries["all"]?.total).toBe(5)
  })
})

describe("resultsUnder", () => {
  it("keeps the results at or below the pointers", () => {
    const results = [result("a", GET), result("b", [...GET, "x"]), result("c", POST), result("d", [])]
    expect(resultsUnder(results, ["/paths/~1pets/get"]).map((r) => r.code)).toEqual(["a", "b"])
    expect(resultsUnder(results, [""]).length).toBe(4)
    expect(resultsUnder(results, [])).toEqual([])
  })
})
