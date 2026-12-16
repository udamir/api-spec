import { range, type LintResult } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { bundleDiagnostics, unrecognizedFormat } from "../../src/engine/diagnostics.ts"
import { format, memoryBundle, memoryDocument } from "./memory.ts"

const SOURCE = "/api/openapi.json"

const diagnostic = (message: string, severity: 0 | 1 = 0, code = "parser"): LintResult => ({
  code,
  message,
  path: [],
  severity,
  source: SOURCE,
  range: range(0, 0, 0, 1),
})

describe("bundleDiagnostics", () => {
  const duplicate = diagnostic('Duplicate key "a": a key may appear once in a mapping, the last value is used')
  const outside = diagnostic("Invalid YAML: an unknown tag", 1)
  const syntax = diagnostic("Unexpected token")
  const build = diagnostic("Build issue", 0, "protoapi-build")

  it("gives repeated keys the severity of parserOptions, and drops those set to -1", async () => {
    const bundled = await memoryBundle(memoryDocument(SOURCE, {}, { diagnostics: [duplicate, outside, syntax, build] }))
    expect(bundleDiagnostics(bundled, { duplicateKeys: 0 })).toEqual([duplicate, outside, syntax, build])
    expect(bundleDiagnostics(bundled, { duplicateKeys: -1 })).toEqual([outside, syntax, build])
    expect(bundleDiagnostics(bundled, { duplicateKeys: 2 })).toEqual([
      { ...duplicate, severity: 2 },
      outside,
      syntax,
      build,
    ])
  })

  it("keeps unresolved references unless the run leaves them out", async () => {
    const bundled = await memoryBundle(memoryDocument(SOURCE, { a: { $ref: "missing.json" } }))
    const options = { duplicateKeys: 0 } as const
    expect(bundleDiagnostics(bundled, options).map((result) => result.code)).toEqual(["unresolved-reference"])
    expect(bundleDiagnostics(bundled, options, { references: false })).toEqual([])
  })
})

describe("unrecognizedFormat", () => {
  it("names the ruleset's formats, with the entry's source when it has one", () => {
    const formats = [format("OpenAPI 3.x", () => false), format("AsyncAPI 2.x", () => false)]
    expect(unrecognizedFormat(memoryDocument(SOURCE, {}), formats)).toEqual({
      code: "unrecognized-format",
      message: "The document's format is none the rules apply to (OpenAPI 3.x, AsyncAPI 2.x)",
      path: [],
      severity: 1,
      source: SOURCE,
      range: range(0, 0, 0, 0),
    })
    expect(unrecognizedFormat(memoryDocument(null, {}), formats)).not.toHaveProperty("source")
  })
})
