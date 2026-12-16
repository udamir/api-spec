import { describe, expect, it } from "vite-plus/test"
import { sarif } from "../../src/report/sarif.ts"
import { CWD, MIXED, range, result } from "./cases.ts"

interface Location {
  physicalLocation: {
    artifactLocation: { uri: string; index?: number }
    region: { startLine: number; startColumn: number; endLine: number; endColumn: number }
  }
  message?: { text: string }
}

interface Run {
  tool: {
    driver: {
      name: string
      version?: string
      informationUri?: string
      rules: { id: string; shortDescription: { text: string }; helpUri?: string }[]
    }
  }
  results: {
    level: string
    message: { text: string }
    ruleId: string
    ruleIndex?: number
    locations?: Location[]
    relatedLocations?: Location[]
  }[]
  columnKind: string
  artifacts: { location: { uri: string } }[]
}

interface Log {
  $schema: string
  version: string
  runs: Run[]
}

const parse = (text: string): Log => JSON.parse(text) as Log

/** The structural rules of SARIF 2.1.0 the format relies on: rule and artifact indexes point at their entries. */
const checkReferences = (log: Log): void => {
  for (const run of log.runs) {
    for (const entry of run.results) {
      if (entry.ruleIndex !== undefined) expect(run.tool.driver.rules[entry.ruleIndex]?.id).toBe(entry.ruleId)
      for (const place of entry.locations ?? []) {
        const { artifactLocation, region } = place.physicalLocation
        expect(run.artifacts[artifactLocation.index ?? -1]?.location.uri).toBe(artifactLocation.uri)
        expect(region.startLine).toBeGreaterThanOrEqual(1)
        expect(region.startColumn).toBeGreaterThanOrEqual(1)
      }
    }
  }
}

describe("sarif", () => {
  it("writes a SARIF 2.1.0 log with a run per tool", () => {
    const log = parse(sarif(MIXED, { cwd: CWD, toolVersion: "1.2.3", toolInformationUri: "https://aspec.example" }))
    checkReferences(log)
    expect(log.version).toBe("2.1.0")
    expect(log.$schema).toBe(
      "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    )
    expect(log.runs.map((run) => run.tool.driver.name)).toEqual(["aspec", "other"])
    const [native, other] = log.runs
    expect(native?.tool.driver.version).toBe("1.2.3")
    expect(native?.tool.driver.informationUri).toBe("https://aspec.example")
    expect(native?.columnKind).toBe("utf16CodeUnits")
    expect(native?.results.map((entry) => [entry.ruleId, entry.level])).toEqual([
      ["tags", "error"],
      ["contact", "warning"],
      ["parser", "note"],
    ])
    expect(native?.results[1]?.locations?.[0]?.physicalLocation.region).toEqual({
      startLine: 10,
      startColumn: 3,
      endLine: 12,
      endColumn: 4,
    })
    expect(native?.results[2]?.locations).toBeUndefined()
    expect(native?.artifacts.map((artifact) => artifact.location.uri)).toEqual(["api/openapi.yaml"])
    expect(native?.tool.driver.rules.find((rule) => rule.id === "contact")?.helpUri).toBe(
      "https://docs.example/contact",
    )
    expect(other?.tool.driver).toEqual({
      name: "other",
      rules: [{ id: "schema", shortDescription: { text: "schema" } }],
    })
    expect(other?.results[0]?.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe("b.json")
  })

  it("lists the described rules first in the options' order, per tool", () => {
    const results = [
      result("b", "m", 1, { source: "/work/a.yaml" }),
      result("a", "m", 1, { source: "/work/a.yaml" }),
      result("z", "m", 1, { source: "/work/a.yaml" }),
      result("a", "m", 1, { source: "/work/a.yaml", tool: "t" }),
    ]
    const rules = [
      { name: "a", description: "Rule a.", rulesetDocumentationUrl: "https://set" },
      { name: "unused" },
      { name: "b", description: "", documentationUrl: "https://b" },
      { name: "a", tool: "t", description: "Tool rule a." },
    ]
    const log = parse(sarif(results, { cwd: CWD, rules }))
    checkReferences(log)
    expect(log.runs[0]?.tool.driver.rules).toEqual([
      { id: "a", shortDescription: { text: "Rule a." }, helpUri: "https://set#a" },
      { id: "b", shortDescription: { text: "b" }, helpUri: "https://b" },
      { id: "z", shortDescription: { text: "z" } },
    ])
    expect(log.runs[1]?.tool.driver.rules).toEqual([{ id: "a", shortDescription: { text: "Tool rule a." } }])
  })

  it("writes related locations, file URLs outside cwd and URLs as they are", () => {
    const entry = result("r", "m", 0, {
      source: "https://example.com/api.yaml",
      from: { source: "/abs/root.yaml", path: [], range: range(3, 0) },
      related: [
        { source: "/work/other file.yaml", path: [], range: range(1, 2), message: "also here" },
        { path: [], range: range(0, 0) },
      ],
    })
    const [run] = parse(sarif([entry], { cwd: "/work" })).runs
    expect(run?.results[0]?.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe("https://example.com/api.yaml")
    expect(run?.results[0]?.relatedLocations).toEqual([
      {
        physicalLocation: {
          artifactLocation: { uri: "../abs/root.yaml" },
          region: { startLine: 4, startColumn: 1, endLine: 4, endColumn: 2 },
        },
      },
      {
        physicalLocation: {
          artifactLocation: { uri: "other%20file.yaml" },
          region: { startLine: 2, startColumn: 3, endLine: 2, endColumn: 4 },
        },
        message: { text: "also here" },
      },
    ])
    const [absolute] = parse(sarif([result("r", "m", 0, { source: "/abs/a.yaml" })], {})).runs
    expect(absolute?.results[0]?.locations?.[0]?.physicalLocation.artifactLocation.uri).toBe("file:///abs/a.yaml")
  })

  it("writes one empty native run without results, and only tool runs when only tools report", () => {
    const empty = parse(sarif([], {}))
    expect(empty.runs).toHaveLength(1)
    expect(empty.runs[0]?.results).toEqual([])
    expect(empty.runs[0]?.tool.driver).toEqual({ name: "aspec", rules: [] })
    const tools = parse(sarif([result("r", "m", 0, { tool: "t" })], {}))
    expect(tools.runs.map((run) => run.tool.driver.name)).toEqual(["t"])
  })

  it("is byte-stable", () => {
    expect(sarif(MIXED, { cwd: CWD })).toBe(sarif(MIXED, { cwd: CWD }))
    expect(sarif(MIXED, { cwd: CWD }).endsWith("}\n")).toBe(true)
  })
})
