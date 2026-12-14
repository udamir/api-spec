import type { LintResult } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { redoclySkips } from "../../src/linter/redocly-skip-gate.ts"

const result = (code: string, path: (string | number)[], message = "m"): LintResult => ({
  code,
  message,
  path,
  severity: 0,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  source: "/api/a.yaml",
})

const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: { "/a": { get: null } },
}

describe("redoclySkips", () => {
  it("returns the results as they are when nothing can name a place the walk skips", async () => {
    const results = [result("security-defined", ["paths", "/a", "get"])]
    expect(await redoclySkips(results, "/api/a.yaml", () => DOCUMENT)).toBe(results)
    expect(await redoclySkips(results, "/api/a.yaml", () => ({ openapi: "3.1.0", paths: 5 }))).toBe(results)
    expect(await redoclySkips(results, "/api/a.yaml", () => undefined)).toBe(results)
  })

  it("drops what Redocly does not report after a struct or unresolved-reference result", async () => {
    const results = [
      result("struct", ["paths", "/a", "get"], "Expected type `Operation` (object) but got `null`"),
      result("security-defined", ["paths", "/a", "get"]),
    ]
    expect(await redoclySkips(results, "/api/a.yaml", () => DOCUMENT)).toEqual([results[0]])
    const unresolved = [result("no-unresolved-refs", ["x"]), result("security-defined", ["paths", "/a", "get"])]
    expect(await redoclySkips(unresolved, "/api/a.yaml", () => DOCUMENT)).toEqual(unresolved)
  })

  it("drops what is below a paths key without a leading slash", async () => {
    const results = [result("security-defined", ["paths", "a", "get"])]
    const document = { ...DOCUMENT, paths: { a: { get: {} } } }
    expect(await redoclySkips(results, "/api/a.yaml", () => document)).toEqual([])
  })
})
