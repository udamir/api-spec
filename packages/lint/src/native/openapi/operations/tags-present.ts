// `operation-tags-present`: every operation has at least one tag (Operation Object `tags`: "A list of tags for API
// documentation control"; untagged operations are left out of grouped documentation).

import { defineNativeRule } from "../../catalog/define.ts"
import { pathsDocument } from "../support/operation.ts"
import { documentedVisitor } from "./documented.ts"

export const operationTagsPresent = defineNativeRule({
  id: "operation-tags-present",
  category: "docs",
  families: ["openapi"],
  recommended: true,
  summary: "Every operation has at least one tag",
  rule: {
    messages: { missing: 'Operation {operation} has no "tags"' },
    kinds: { "oas:Operation": documentedVisitor("tags") },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { tags: [], responses: {} }\n"),
      messages: ['Operation "GET /pets" has no "tags"'],
    },
    { kind: "valid", document: pathsDocument("  /pets:\n    get: { tags: [pets], responses: {} }\n") },
  ],
})
