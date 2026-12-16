// ESLint's messages as the linter's results: the rule id (a parse failure has none and becomes `parser`), the message,
// ESLint's severity (2 error, 1 warning) and its 1-based lines and columns converted to the 0-based range.

import type { Range } from "../../core/index.ts"
import { getProp } from "../../core/index.ts"
import type { ToolResult } from "../contract.ts"

const zeroBased = (value: unknown, fallback: number): number =>
  typeof value === "number" && value > 0 ? value - 1 : fallback

const rangeOf = (message: unknown): Range => {
  const line = zeroBased(getProp(message, "line"), 0)
  const character = zeroBased(getProp(message, "column"), 0)
  return {
    start: { line, character },
    end: {
      line: zeroBased(getProp(message, "endLine"), line),
      character: zeroBased(getProp(message, "endColumn"), character),
    },
  }
}

/** One message as a result. */
export const eslintResult = (message: unknown, source: string | null): ToolResult => {
  const ruleId = getProp(message, "ruleId")
  return {
    code: typeof ruleId === "string" ? ruleId : "parser",
    message: String(getProp(message, "message")),
    path: [],
    severity: getProp(message, "severity") === 2 || getProp(message, "fatal") === true ? 0 : 1,
    ...(source === null ? {} : { source }),
    range: rangeOf(message),
    tool: "graphql-eslint",
  }
}
