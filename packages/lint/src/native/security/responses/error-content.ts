// response-error-content: every error response (status 4xx or 5xx, or the ranges 4XX and 5XX) of an operation describes
// its body: OpenAPI 3.x `content`, Swagger 2.0 `schema`. An undescribed error body is where stack traces and internal
// details leak. HEAD responses have no body (RFC 9110 section 9.3.2) and are not checked.

import { getObject, getProp, isObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { missing, quote } from "../../catalog/messages.ts"
import { apiOperation } from "../support/operations.ts"
import { responseEntries } from "./declared.ts"

const ERROR_CODE = /^[45](?:\d\d|XX)$/

/** The member that describes a response body in the document's version, when the response lacks it. */
const missingBody = (response: unknown, version: string): string | undefined => {
  if (version === "oas2") return getProp(response, "schema") === undefined ? "schema" : undefined
  const content = getObject(response, "content")
  return content === undefined || Object.keys(content).length === 0 ? "content" : undefined
}

export const errorContent = defineNativeRule({
  id: "response-error-content",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Error responses describe their body",
  rule: {
    kinds: ["oas:Operation"],
    visit(node, ctx) {
      const operation = apiOperation(node)
      if (operation === undefined || operation.method === "head") return
      for (const [code, response] of responseEntries(node)) {
        if (!ERROR_CODE.test(code) || !isObject(response)) continue
        const member = missingBody(response, node.version)
        if (member === undefined) continue
        const subject = `Error response ${quote(code)} of operation ${operation.name}`
        ctx.report({ message: missing(subject, member), path: ["responses", code] })
      }
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok }, '404': { description: not found } }\n",
      messages: ['Error response "404" of operation "GET /pets" has no "content"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses:\n        '200': { description: ok }\n        '404':\n          description: not found\n          content: { application/problem+json: { schema: { type: object } } }\n",
    },
  ],
})
