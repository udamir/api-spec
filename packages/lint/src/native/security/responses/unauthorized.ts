// response-unauthorized-declared: a secured operation declares its 401 response. RFC 9110 section 15.5.2: the server
// answers 401 (Unauthorized) when the request lacks valid credentials, with the challenge in `WWW-Authenticate`; a
// client of a secured operation meets it, so the contract documents it. An operation is secured when one of its
// security requirements names a scheme.

import { defineNativeRule } from "../../catalog/define.ts"
import { apiOperation, isSecured, securityOf } from "../support/operations.ts"
import { declares, responsesPath } from "./declared.ts"

export const unauthorizedDeclared = defineNativeRule({
  id: "response-unauthorized-declared",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Secured operations declare a 401 response",
  rule: {
    messages: { missing: 'Secured operation {operation} has no "401" response' },
    kinds: ["oas:Operation"],
    visit(node, ctx) {
      const operation = apiOperation(node)
      if (operation === undefined || !isSecured(securityOf(node)) || declares(node, "401")) return
      ctx.report({ message: ctx.message("missing", { operation: operation.name }), path: responsesPath(node) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ bearer: [] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer }\n",
      messages: ['Secured operation "GET /pets" has no "401" response'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ bearer: [] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok }, '401': { description: no credentials } }\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer }\n",
    },
  ],
})
