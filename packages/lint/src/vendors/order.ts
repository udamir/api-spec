// The order of a tool's results: by source, position, code, message and path, compared by code point, so a tool's
// output order (which may follow its internal traversal) never changes the linter's output.

import { codePointCompare, compareRanges } from "../core/index.ts"
import type { ToolResult } from "./contract.ts"

const compare = (a: ToolResult, b: ToolResult): number =>
  codePointCompare(a.source ?? "", b.source ?? "") ||
  compareRanges(a.range, b.range) ||
  codePointCompare(a.code, b.code) ||
  codePointCompare(a.message, b.message) ||
  codePointCompare(JSON.stringify(a.path), JSON.stringify(b.path))

/** The results in their stable order. */
export const ordered = (results: readonly ToolResult[]): ToolResult[] => [...results].sort(compare)
