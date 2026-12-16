import { describe, expect, it } from "vite-plus/test"
import { FORMAT_NAMES, formatResults, isFormatName } from "../../src/reporters.ts"
import { CWD, MIXED } from "./cases.ts"

describe("formatResults", () => {
  it("names every format, gitlab as an alias of code-climate", () => {
    expect([...FORMAT_NAMES]).toEqual([
      "json",
      "stylish",
      "junit",
      "text",
      "teamcity",
      "github-actions",
      "sarif",
      "code-climate",
      "gitlab",
      "markdown",
    ])
    expect(isFormatName("sarif")).toBe(true)
    expect(isFormatName("toString")).toBe(false)
    expect(formatResults(MIXED, "gitlab", { cwd: CWD })).toBe(formatResults(MIXED, "code-climate", { cwd: CWD }))
  })

  it("gives byte-stable output without colour, ending with a line break", () => {
    for (const format of FORMAT_NAMES) {
      const once = formatResults(MIXED, format, { cwd: CWD })
      expect(formatResults(MIXED, format, { cwd: CWD })).toBe(once)
      expect(once).not.toContain("\u001b[")
      expect(once.endsWith("\n")).toBe(true)
    }
  })

  it("defaults the options", () => {
    expect(formatResults([], "json")).toBe("[]\n")
    expect(formatResults([], "stylish")).toBe("")
  })
})
