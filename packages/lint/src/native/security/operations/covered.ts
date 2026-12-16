// security-operation-covered: every operation of the API names a security scheme a client authenticates with (OpenAPI
// Operation Object `security`, else the document's); an operation without one is open to any client.

import { defineNativeRule } from "../../catalog/define.ts"
import { apiOperation, isSecured, isWriteMethod, securityOf } from "../support/operations.ts"

export const operationCovered = defineNativeRule<undefined, { methods: string }>({
  id: "security-operation-covered",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Every operation has a security requirement that names a scheme",
  options: {
    methods: {
      type: "string",
      default: "all",
      values: ["all", "writes"],
      summary: "Which operations need one: all, or only those whose method is not safe (RFC 9110 section 9.2.1)",
    },
  },
  rule: {
    messages: { uncovered: "Operation {operation} has no security requirement" },
    kinds: ["oas:Operation"],
    visit(node, ctx) {
      const operation = apiOperation(node)
      if (operation === undefined) return
      if (ctx.options.methods === "writes" && !isWriteMethod(operation.method)) return
      // An empty list, or a list of empty requirement objects, lets every client in without credentials.
      if (!isSecured(securityOf(node))) ctx.report({ message: ctx.message("uncovered", { operation: operation.name }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\n",
      messages: ['Operation "GET /pets" has no security requirement'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ bearer: [] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer }\n",
    },
    {
      kind: "valid",
      options: { methods: "writes" },
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
