import { describe, expect, it } from "vite-plus/test"

import type { SeverityNumber } from "../../src/core/index.ts"

import { result } from "./cases.ts"
import { FORMAT_NAMES, formatResults, isFormatName } from "../../src/report/index.ts"

describe("format names", () => {
  it("lists Spectral CLI's formats", () => {
    expect(FORMAT_NAMES).toEqual([
      "json",
      "stylish",
      "junit",
      "html",
      "text",
      "teamcity",
      "pretty",
      "github-actions",
      "sarif",
      "code-climate",
      "gitlab",
      "markdown",
    ])
    expect(isFormatName("sarif")).toBe(true)
    expect(isFormatName("toString")).toBe(false)
    expect(isFormatName("SARIF")).toBe(false)
  })

  it("formats gitlab as code-climate", () => {
    const results = [result({ source: "/repo/api.yaml" })]
    expect(formatResults(results, "gitlab", {})).toBe(formatResults(results, "code-climate"))
  })
})

describe("failSeverity", () => {
  const results = ([0, 1, 2, 3] as const).map((severity) =>
    result({ severity, code: `rule-${severity}`, source: "/r/a.yaml" }),
  )
  const testcases = (failSeverity?: SeverityNumber): number =>
    formatResults(results, "junit", failSeverity === undefined ? {} : { failSeverity }).split("<testcase ").length - 1

  it("lists the results of that severity or more severe in junit, errors by default", () => {
    expect([testcases(), testcases(0), testcases(1), testcases(2), testcases(3)]).toEqual([1, 1, 2, 3, 4])
    expect(formatResults(results, "junit", { failSeverity: 1 })).toContain('tests="2" errors="0" failures="2"')
  })

  it("does not change the other formats", () => {
    for (const format of FORMAT_NAMES.filter((name) => name !== "junit"))
      expect(formatResults(results, format, { failSeverity: 3 })).toBe(
        formatResults(results, format, { failSeverity: 0 }),
      )
  })
})

describe("cwd", () => {
  const results = [result({ source: "/repo/specs/api.yaml" }), result({ source: undefined })]

  it("keeps absolute sources without a cwd and relativises them with one", () => {
    expect(formatResults(results, "github-actions")).toContain("file=/repo/specs/api.yaml,")
    expect(formatResults(results, "github-actions", { cwd: "/repo" })).toContain("file=specs/api.yaml,")
    expect(formatResults(results, "github-actions", { cwd: "/repo" })).toContain("file=.,")
    expect(formatResults(results, "code-climate", { cwd: "/repo/other" })).toContain('"path": "../specs/api.yaml"')
    expect(formatResults(results, "sarif", { cwd: "/repo" })).toContain('"uri": "specs/api.yaml"')
  })
})

describe("junit class names", () => {
  it("strips the extension only at the end of the source", () => {
    const output = formatResults(
      [result({ source: "/r/dir.yaml/", severity: 0 }), result({ source: "/r/a.b.json", severity: 0 })],
      "junit",
    )
    expect(output).toContain('classname="/r/dir.yaml/"')
    expect(output).toContain('classname="/r/a.b"')
  })
})

describe("sources Spectral cannot group", () => {
  it("groups a __proto__ source like any other (Spectral throws)", () => {
    expect(formatResults([result({ source: "__proto__" })], "text")).toBe(
      '__proto__:4:5 warning info-contact "Info object must have "contact" object."',
    )
  })
})

describe("sarif", () => {
  it("omits the tool version and URI when not given and lists no rules without a ruleset", () => {
    const log = JSON.parse(formatResults([result({ code: "x" })], "sarif")) as {
      runs: { tool: { driver: object }; results: object[] }[]
    }
    expect(log.runs[0]!.tool.driver).toEqual({ name: "aspec", rules: [] })
    expect(log.runs[0]!.results[0]).not.toHaveProperty("ruleIndex")
  })

  it("indexes the first rule of a name and describes rules without a description", () => {
    const rules = [
      { name: "a", description: "" },
      { name: "b", description: "first" },
      { name: "b", description: "second" },
    ]
    const log = JSON.parse(formatResults([result({ code: "b" })], "sarif", { rules, toolVersion: "1.0.0" })) as {
      runs: {
        tool: { driver: { rules: { shortDescription: { text: string } }[]; version: string } }
        results: { ruleIndex: number }[]
      }[]
    }
    expect(log.runs[0]!.results[0]!.ruleIndex).toBe(1)
    expect(log.runs[0]!.tool.driver.rules[0]!.shortDescription.text).toBe("No description.")
    expect(log.runs[0]!.tool.driver.version).toBe("1.0.0")
  })

  it("falls back to column 1 and the start line for positions before the document", () => {
    const output = formatResults([result({ range: [-1, -1, -1, -1] }), result({ range: [2, -1, -1, 5] })], "sarif")
    const log = JSON.parse(output) as {
      runs: { results: { locations: { physicalLocation: { region: object } }[] }[] }[]
    }
    const regions = log.runs[0]!.results.map((entry) => entry.locations[0]!.physicalLocation.region)
    expect(regions).toEqual([
      { startLine: 0, startColumn: 1, endLine: 0, endColumn: 1 },
      { startLine: 3, startColumn: 1, endLine: 3, endColumn: 6 },
    ])
  })
})

describe("documentation links", () => {
  it("use the first rule of a name", () => {
    const rules = [
      { name: "a", documentationUrl: "https://one" },
      { name: "a", documentationUrl: "https://two" },
    ]
    expect(formatResults([result({ code: "a" })], "github-actions", { rules })).toContain(
      "%0ADocumentation: https://one",
    )
    expect(formatResults([result({ code: "a" })], "markdown", { rules })).toContain("[a](https://one)")
  })
})
