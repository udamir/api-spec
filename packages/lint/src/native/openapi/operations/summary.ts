// `operation-summary`: every operation has a summary (Operation Object `summary`: "A short summary of what the
// operation does").

import { defineNativeRule } from "../../catalog/define.ts"
import { pathsDocument } from "../support/operation.ts"
import { documentedVisitor } from "./documented.ts"

export const operationSummary = defineNativeRule({
  id: "operation-summary",
  category: "docs",
  families: ["openapi"],
  recommended: true,
  summary: "Every operation has a summary",
  rule: {
    messages: { missing: 'Operation {operation} has no "summary"' },
    kinds: { "oas:Operation": documentedVisitor("summary") },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { responses: {} }\n"),
      messages: ['Operation "GET /pets" has no "summary"'],
    },
    { kind: "valid", document: pathsDocument("  /pets:\n    get: { summary: List pets, responses: {} }\n") },
  ],
})
