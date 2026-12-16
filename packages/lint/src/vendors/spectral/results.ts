// Spectral's diagnostics as the linter's results: they already carry code, message, path, severity, source and range;
// the result names the tool and keeps the rule's documentation page.

import { getProp, isString, type JsonPath, type Range, type SeverityNumber } from "../../core/index.ts"
import type { ToolResult } from "../contract.ts"

const isSeverity = (value: unknown): value is SeverityNumber => value === 0 || value === 1 || value === 2 || value === 3

const position = (value: unknown): { line: number; character: number } => ({
  line: Number(getProp(value, "line") ?? 0),
  character: Number(getProp(value, "character") ?? 0),
})

const rangeOf = (value: unknown): Range => ({
  start: position(getProp(value, "start")),
  end: position(getProp(value, "end")),
})

const pathOf = (value: unknown): JsonPath =>
  Array.isArray(value) ? value.map((segment) => (typeof segment === "number" ? segment : String(segment))) : []

/** One diagnostic as a result. */
export const spectralResult = (diagnostic: unknown): ToolResult => {
  const source = getProp(diagnostic, "source")
  const severity = getProp(diagnostic, "severity")
  const documentationUrl = getProp(diagnostic, "documentationUrl")
  return {
    code: String(getProp(diagnostic, "code")),
    message: String(getProp(diagnostic, "message")),
    path: pathOf(getProp(diagnostic, "path")),
    severity: isSeverity(severity) ? severity : 0,
    ...(isString(source) ? { source } : {}),
    range: rangeOf(getProp(diagnostic, "range")),
    ...(isString(documentationUrl) ? { documentationUrl } : {}),
    tool: "spectral",
  }
}
