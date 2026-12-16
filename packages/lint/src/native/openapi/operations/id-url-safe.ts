// `operation-id-url-safe`: an `operationId` uses only characters a URL carries without escaping (the unreserved
// characters of RFC 3986: letters, digits, "-", ".", "_" and "~"); operation ids appear in links (`operationRef`
// fragments, documentation anchors) and generated code.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { pathsDocument } from "../support/operation.ts"
import { onObjects } from "../../common/support/visit.ts"

const UNRESERVED = /^[A-Za-z0-9\-._~]*$/

const visit = onObjects((value, _node, ctx) => {
  const id = value["operationId"]
  if (typeof id === "string" && !UNRESERVED.test(id))
    ctx.report({ message: ctx.message("unsafe", { id: quote(id) }), path: ["operationId"] })
})

export const operationIdUrlSafe = defineNativeRule({
  id: "operation-id-url-safe",
  category: "design",
  families: ["openapi"],
  recommended: false,
  summary: "An operationId uses only characters a URL carries without escaping",
  rule: {
    messages: { unsafe: "Operation ID {id} contains characters that need escaping in a URL" },
    kinds: { "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get: { operationId: 'list pets', responses: {} }\n"),
      messages: ['Operation ID "list pets" contains characters that need escaping in a URL'],
    },
    { kind: "valid", document: pathsDocument("  /pets:\n    get: { operationId: list-pets_v1.2, responses: {} }\n") },
  ],
})
