// response-forbidden-declared: a secured operation declares its 403 response. RFC 9110 section 15.5.4: the server
// answers 403 (Forbidden) when it understood the request and the credentials but refuses it, as when the client lacks
// a scope or role; a client of an authorized operation meets it, so the contract documents it. With the
// option `scopedOnly`, only operations whose security requirements list scopes or roles need it.

import { defineNativeRule } from "../../catalog/define.ts"
import { apiOperation, hasScopes, isSecured, securityOf } from "../support/operations.ts"
import { declares, responsesPath } from "./declared.ts"

export const forbiddenDeclared = defineNativeRule<undefined, { scopedOnly: boolean }>({
  id: "response-forbidden-declared",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Secured operations declare a 403 response",
  options: {
    scopedOnly: {
      type: "boolean",
      default: false,
      summary: "Only operations whose security requirements list scopes or roles need a 403 response",
    },
  },
  rule: {
    messages: { missing: 'Secured operation {operation} has no "403" response' },
    kinds: ["oas:Operation"],
    visit(node, ctx) {
      const operation = apiOperation(node)
      const security = securityOf(node)
      if (operation === undefined || !isSecured(security) || declares(node, "403")) return
      if (ctx.options.scopedOnly && !hasScopes(security)) return
      ctx.report({ message: ctx.message("missing", { operation: operation.name }), path: responsesPath(node) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ bearer: [] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer }\n",
      messages: ['Secured operation "GET /pets" has no "403" response'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ bearer: [] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok }, '403': { description: not allowed } }\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer }\n",
    },
    {
      kind: "valid",
      options: { scopedOnly: true },
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ bearer: [] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer }\n",
    },
  ],
})
