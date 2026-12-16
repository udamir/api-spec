// security-scheme-no-http-basic: no security scheme uses HTTP Basic authentication (RFC 7617), which sends the user's
// password, only encoded, with every request. OpenAPI 3.x: `type: http` with the `scheme` "basic" (an authentication
// scheme name is case-insensitive, RFC 9110 section 11.1); Swagger 2.0: `type: basic`.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"

const isHttpBasic = (scheme: unknown): boolean => {
  const type = getString(scheme, "type")
  return type === "basic" || (type === "http" && getString(scheme, "scheme")?.toLowerCase() === "basic")
}

export const schemeNoHttpBasic = defineNativeRule({
  id: "security-scheme-no-http-basic",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "No security scheme uses HTTP Basic authentication",
  rule: {
    messages: { basic: "Security scheme {name} uses HTTP Basic authentication" },
    kinds: ["oas:SecurityScheme"],
    visit(node, ctx) {
      if (isHttpBasic(node.value)) ctx.report({ message: ctx.message("basic", { name: quote(node.prop("name")) }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    basicAuth: { type: http, scheme: basic }\n",
      messages: ['Security scheme "basicAuth" uses HTTP Basic authentication'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    bearer: { type: http, scheme: bearer, bearerFormat: JWT }\n",
    },
  ],
})
