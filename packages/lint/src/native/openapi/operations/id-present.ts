// `operation-id-present`: every operation has an `operationId` (Operation Object `operationId`: the unique string that
// tools and libraries use to identify the operation).

import { defineNativeRule } from "../../catalog/define.ts"
import { operationName, pathsDocument } from "../support/operation.ts"
import { onObjects } from "../../common/support/visit.ts"

const visit = onObjects((value, node, ctx) => {
  const id = value["operationId"]
  if (typeof id !== "string" || id === "")
    ctx.report({ message: ctx.message("missing", { operation: operationName(node) }) })
})

export const operationIdPresent = defineNativeRule({
  id: "operation-id-present",
  category: "design",
  families: ["openapi"],
  recommended: true,
  summary: "Every operation has an operationId",
  rule: {
    messages: { missing: 'Operation {operation} has no "operationId"' },
    kinds: { "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { responses: { '200': { description: ok } } }\n"),
      messages: ['Operation "GET /pets" has no "operationId"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets:\n    get: { operationId: listPets, responses: { '200': { description: ok } } }\n",
      ),
    },
  ],
})
