// security-scheme-no-key-in-query: no API key is sent in the query string. An API key security scheme names where the
// key goes (`in`: "query", "header" or "cookie"); in the query it becomes part of the URL, which servers, proxies and
// browsers record in logs and history (RFC 9110 section 17.9).

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"

export const schemeNoKeyInQuery = defineNativeRule({
  id: "security-scheme-no-key-in-query",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "No API key security scheme sends its key in the query string",
  rule: {
    messages: { query: "API key {key} of security scheme {name} is sent in the query string" },
    kinds: ["oas:SecurityScheme"],
    visit(node, ctx) {
      const scheme = node.value
      if (getString(scheme, "type") !== "apiKey" || getString(scheme, "in") !== "query") return
      const key = quote(getString(scheme, "name") ?? "")
      ctx.report({ message: ctx.message("query", { key, name: quote(node.prop("name")) }), path: ["in"] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    key: { type: apiKey, name: api_key, in: query }\n",
      messages: ['API key "api_key" of security scheme "key" is sent in the query string'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    key: { type: apiKey, name: X-API-Key, in: header }\n",
    },
  ],
})
