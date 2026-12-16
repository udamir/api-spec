// `operation-response-client-error`: every operation documents how it rejects a bad request, a 4xx code or range.

import { defineNativeRule } from "../../catalog/define.ts"
import { pathsDocument } from "../support/operation.ts"
import { classVisitor } from "./responses.ts"

export const operationResponseClientError = defineNativeRule({
  id: "operation-response-client-error",
  category: "design",
  families: ["openapi"],
  recommended: false,
  summary: "Every operation defines a 4xx response",
  rule: {
    messages: { missing: "Operation {operation} defines no 4xx response" },
    kinds: { "oas:Operation": classVisitor(["4"]) },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { responses: { '200': { description: ok } } }\n"),
      messages: ['Operation "GET /pets" defines no 4xx response'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets:\n    get: { responses: { '200': { description: ok }, '400': { description: bad } } }\n",
      ),
    },
  ],
})
