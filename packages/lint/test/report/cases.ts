// Hand-written results for the format tests.

import type { LintResult, SeverityNumber } from "../../src/core/index.ts"

export const CWD = "/work"

export const range = (line: number, character: number, endLine = line, endCharacter = character + 1) => ({
  start: { line, character },
  end: { line: endLine, character: endCharacter },
})

export const result = (
  code: string,
  message: string,
  severity: SeverityNumber,
  extra: Partial<LintResult> = {},
): LintResult => ({ code, message, severity, path: [], range: range(0, 0), ...extra })

/** Results of one file, another file, a tool, and a source-less document; messages with line breaks and markup. */
export const MIXED: readonly LintResult[] = [
  result("tags", "Operation must have tags.", 0, {
    source: "/work/api/openapi.yaml",
    path: ["paths", "/a~b", "get"],
    range: range(2, 4, 2, 9),
  }),
  result("contact", 'Two\nlines | <x> & "q"', 1, {
    source: "/work/api/openapi.yaml",
    path: ["info"],
    range: range(9, 2, 11, 3),
    documentationUrl: "https://docs.example/contact",
  }),
  result("schema", "界 wide", 2, { source: "/work/b.json", tool: "other", range: range(0, 0, 0, 1) }),
  result("parser", "m", 3),
]
