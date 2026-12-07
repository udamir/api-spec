import { range, type LintResult } from "../../src/core/index.ts"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { entryDiagnostics, formatAgain } from "../../src/engine/diagnostics.ts"

const require = createRequire(import.meta.url)
const errors = require(join(dirname(require.resolve("@stoplight/spectral-core")), "errorMessages.js")) as {
  formatParserDiagnostics: (diagnostics: LintResult[], source: string | null) => LintResult[]
}

const diagnostic = (message: string, path: (string | number)[], code = "parser"): LintResult => ({
  code,
  message,
  path,
  severity: 0,
  range: range(0, 0, 0, 1),
})

describe("diagnostics", () => {
  it("formats referenced documents' parser diagnostics a second time, as spectral-core does", () => {
    const cases = [
      diagnostic("Duplicate key: a", ["x", "a"]),
      diagnostic("Duplicate key: $&", ["$&"]),
      diagnostic("unexpected endOfFile in flowMapping", []),
      diagnostic("Property name expected", [0]),
      diagnostic("Unchanged", ["k"]),
    ]
    for (const input of cases) {
      const [expected] = errors.formatParserDiagnostics([{ ...input }], null)
      expect(formatAgain(input).message).toBe(expected?.message)
    }
    const other = diagnostic("Duplicate key", ["a"], "invalid-ref")
    expect(formatAgain(other)).toBe(other)
    const same = diagnostic("Unchanged", [])
    expect(formatAgain(same)).toBe(same)
  })

  it("keeps entry diagnostics that parserOptions do not configure", () => {
    const kept = [diagnostic("Unexpected token", []), diagnostic("Duplicate key: a", ["a"], "other")]
    expect(entryDiagnostics(kept, { duplicateKeys: -1, incompatibleValues: -1 })).toEqual(kept)
  })
})
