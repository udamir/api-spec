// response-rate-limit-declared: every operation tells its clients about rate limiting, by a 429 (Too Many Requests, RFC
// 6585 section 4) response or by rate-limit headers on a response (`RateLimit`, `RateLimit-Policy` and the
// `RateLimit-*`/`X-RateLimit-*` fields in use, or `Retry-After`, RFC 9110 section 10.2.3). An API without limits is
// open to resource exhaustion.

import { defineNativeRule } from "../../catalog/define.ts"
import { apiOperation } from "../support/operations.ts"
import { declares, headerNames, responseEntries, responsesPath } from "./declared.ts"

/** A header field that tells the client about a rate limit (field names are case-insensitive, RFC 9110 section 5.1). */
const RATE_LIMIT_HEADER = /^(?:x-)?rate-?limit(?:-|$)|^retry-after$/i

export const rateLimitDeclared = defineNativeRule({
  id: "response-rate-limit-declared",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Operations declare a 429 response or rate-limit headers",
  rule: {
    messages: {
      missing: 'Operation {operation} declares neither a "429" response nor rate-limit headers',
    },
    kinds: ["oas:Operation"],
    visit(node, ctx) {
      const operation = apiOperation(node)
      if (operation === undefined || declares(node, "429")) return
      const headers = responseEntries(node).flatMap(([, response]) => headerNames(response))
      if (headers.some((name) => RATE_LIMIT_HEADER.test(name))) return
      ctx.report({ message: ctx.message("missing", { operation: operation.name }), path: responsesPath(node) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\n",
      messages: ['Operation "GET /pets" declares neither a "429" response nor rate-limit headers'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok }, '429': { description: too many requests } }\n",
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses:\n        '200':\n          description: ok\n          headers: { RateLimit: { schema: { type: string } } }\n",
    },
  ],
})
