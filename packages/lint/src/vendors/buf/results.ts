// buf's JSON lines as the linter's results: the rule type as the code, the message, the file resolved against the
// directory buf ran in, and buf's 1-based lines and columns (end column exclusive) converted to the 0-based range.

import { resolve } from "node:path"
import { getProp, isString } from "../../core/index.ts"
import type { ToolResult } from "../contract.ts"

const zeroBased = (value: unknown): number => (typeof value === "number" && value > 0 ? value - 1 : 0)

/** One line of buf's output as a result; undefined for a line that is not a problem. */
export const bufResult = (line: string, directory: string): ToolResult | undefined => {
  let problem: unknown
  try {
    problem = JSON.parse(line)
  } catch {
    return undefined
  }
  const path = getProp(problem, "path")
  const type = getProp(problem, "type")
  if (!isString(type)) return undefined
  return {
    code: type,
    message: String(getProp(problem, "message")),
    path: [],
    severity: 0,
    ...(isString(path) ? { source: resolve(directory, path) } : {}),
    range: {
      start: {
        line: zeroBased(getProp(problem, "start_line")),
        character: zeroBased(getProp(problem, "start_column")),
      },
      end: { line: zeroBased(getProp(problem, "end_line")), character: zeroBased(getProp(problem, "end_column")) },
    },
    tool: "buf",
  }
}
