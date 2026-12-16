// `operation-description`: every operation has a description (Operation Object `description`: "A verbose explanation
// of the operation behavior").

import { defineNativeRule } from "../../catalog/define.ts"
import { pathsDocument } from "../support/operation.ts"
import { documentedVisitor } from "./documented.ts"

export const operationDescription = defineNativeRule({
  id: "operation-description",
  category: "docs",
  families: ["openapi"],
  recommended: false,
  summary: "Every operation has a description",
  rule: {
    messages: { missing: 'Operation {operation} has no "description"' },
    kinds: { "oas:Operation": documentedVisitor("description") },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { description: ' ', responses: {} }\n"),
      messages: ['Operation "GET /pets" has no "description"'],
    },
    { kind: "valid", document: pathsDocument("  /pets:\n    get: { description: Lists the pets, responses: {} }\n") },
  ],
})
