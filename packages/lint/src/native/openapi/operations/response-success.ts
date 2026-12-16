// `operation-response-success`: every operation defines a successful response, a 2xx or 3xx code or range (Responses
// Object: "The Responses Object MUST contain at least one response code, and if only one response code is provided it
// SHOULD be the response for a successful operation call").

import { defineNativeRule } from "../../catalog/define.ts"
import { pathsDocument } from "../support/operation.ts"
import { classVisitor } from "./responses.ts"

export const operationResponseSuccess = defineNativeRule({
  id: "operation-response-success",
  category: "design",
  families: ["openapi"],
  recommended: true,
  summary: "Every operation defines a 2xx or 3xx response",
  rule: {
    messages: { missing: "Operation {operation} defines no 2xx or 3xx response" },
    kinds: { "oas:Operation": classVisitor(["2", "3"]) },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { responses: { '404': { description: missing } } }\n"),
      messages: ['Operation "GET /pets" defines no 2xx or 3xx response'],
    },
    { kind: "valid", document: pathsDocument("  /pets:\n    get: { responses: { 2XX: { description: ok } } }\n") },
  ],
})
