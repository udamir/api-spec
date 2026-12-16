import { describe, expect, it } from "vite-plus/test"
import { runBody, toInput, toOptions, toResults, toRuleInfos, toRun } from "../../src/linter/wire.ts"

const range = { start: { line: 0, character: 1 }, end: { line: 2, character: 3 } }
const result = {
  code: "a",
  message: "m",
  path: ["paths", 0],
  severity: 1,
  source: "/a.yaml",
  range,
  pointer: "/paths/0",
}

describe("toResults", () => {
  it("accepts results as lint returns them", () => {
    const { source: _source, ...sourceless } = result
    const place = { source: "/b.yaml", path: ["info"], range, onKey: true, message: "here" }
    const extras = {
      ...result,
      onKey: false,
      canonical: "c",
      tool: "t",
      from: { path: [], range },
      related: [place],
      suggest: ["x", 1, true, null],
    }
    const results = [result, sourceless, { ...result, documentationUrl: "https://x" }, extras]
    expect(toResults(results)).toBe(results)
    expect(toResults([])).toEqual([])
  })

  it("rejects anything else", () => {
    const invalid = [
      { ...result, extra: 1 },
      { ...result, code: 1 },
      { ...result, message: null },
      { ...result, pointer: 1 },
      { ...result, severity: 4 },
      { ...result, severity: -1 },
      { ...result, source: 1 },
      { ...result, documentationUrl: false },
      { ...result, path: "a" },
      { ...result, path: [true] },
      { ...result, path: [1.5] },
      { ...result, range: { start: { line: 0, character: 0 } } },
      { ...result, range: { start: { line: 0, character: 0 }, end: { line: "1", character: 0 } } },
      { ...result, onKey: 1 },
      { ...result, canonical: 1 },
      { ...result, tool: 1 },
      { ...result, from: [] },
      { ...result, from: { path: [], range, extra: 1 } },
      { ...result, from: { path: [], range, source: 1 } },
      { ...result, from: { path: [], range, message: 1 } },
      { ...result, from: { path: [], range, onKey: "yes" } },
      { ...result, from: { path: "a", range } },
      { ...result, from: { path: [], range: null } },
      { ...result, related: {} },
      { ...result, related: [null] },
      { ...result, suggest: "x" },
      { ...result, suggest: [{}] },
      [result],
      null,
    ]
    for (const item of invalid) expect(toResults([result, item])).toBeUndefined()
    expect(toResults({ 0: result })).toBeUndefined()
  })
})

describe("toRuleInfos", () => {
  it("restores absent members", () => {
    expect(toRuleInfos([{ name: "a", severity: 0, enabled: true, description: "d", documentationUrl: "u" }])).toEqual([
      { name: "a", description: "d", documentationUrl: "u", severity: 0, enabled: true },
    ])
    const [info] = toRuleInfos([{ name: "b", severity: -1, enabled: false }]) ?? []
    expect(Object.keys(info ?? {})).toEqual(["name", "description", "documentationUrl", "severity", "enabled"])
  })

  it("rejects anything else", () => {
    expect(toRuleInfos({})).toBeUndefined()
    for (const item of [null, { name: 1, severity: 0, enabled: true }, { name: "a", severity: 0.5, enabled: true }])
      expect(toRuleInfos([item])).toBeUndefined()
    expect(toRuleInfos([{ name: "a", severity: 0, enabled: "yes" }])).toBeUndefined()
  })
})

describe("toInput", () => {
  it("reads every input a worker can lint", () => {
    expect(toInput("a.yaml")).toBe("a.yaml")
    expect(toInput({ file: "a.yaml" })).toEqual({ file: "a.yaml" })
    expect(toInput({ proto: ["a.proto"] })).toEqual({ proto: ["a.proto"] })
    expect(toInput({ text: "t", source: "s" })).toEqual({ text: "t", source: "s" })
    expect(toInput({ text: "t", source: null })).toEqual({ text: "t" })
  })

  it("rejects anything else", () => {
    for (const value of [undefined, 1, { proto: [1] }, { document: {} }, { file: 1 }])
      expect(toInput(value)).toBeUndefined()
  })
})

describe("toRun", () => {
  const rule = { name: "r", severity: 0, enabled: true }
  const rules = [rule]

  it("reads a run with or without its ignore-file use, as runBody writes it", () => {
    const run = { results: [], rules: [{ ...rule, description: undefined, documentationUrl: undefined }] }
    const used = { ...run, suppression: { used: ["id"], suppressed: 2 } }
    expect(toRun(JSON.parse(JSON.stringify(runBody(run))))).toEqual(run)
    expect(toRun(JSON.parse(JSON.stringify(runBody({ ...used, extra: 1 } as typeof used))))).toEqual(used)
  })

  it("rejects a run whose ignore-file use is not of its shape", () => {
    for (const suppression of [null, {}, { used: [1], suppressed: 1 }, { used: [], suppressed: 0.5 }])
      expect(toRun({ results: [], rules, suppression })).toBeUndefined()
    expect(toRun({ results: [], rules: 1 })).toBeUndefined()
  })
})

describe("toOptions", () => {
  it("keeps the serializable options of their types", () => {
    const options = {
      ruleset: "r.yaml",
      cwd: "/w",
      discover: false,
      defaults: false,
      ignoreUnknownFormat: true,
      encoding: "latin1",
      root: "/r",
      allowRemote: ["h"],
      references: "ignore",
      cache: "/c",
      ignoreFiles: ["/i.yaml"],
      applyIgnoreFiles: false,
    }
    expect(toOptions(options)).toEqual(options)
    expect(toOptions({ loader: { allowRemote: ["h"] }, references: "follow" })).toEqual({ references: "follow" })
  })

  it("drops members of other types", () => {
    expect(toOptions(null)).toEqual({})
    expect(toOptions({ ruleset: 1, encoding: "klingon", references: "maybe", allowRemote: "h", loader: [] })).toEqual(
      {},
    )
    expect(toOptions({ discover: "no", ignoreFiles: [1], applyIgnoreFiles: "no" })).toEqual({})
  })
})
