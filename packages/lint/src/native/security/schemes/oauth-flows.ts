// security-oauth-no-implicit and security-oauth-no-password: no OAuth 2.0 security scheme allows a grant that the OAuth
// 2.0 Security Best Current Practice rules out. RFC 9700 section 2.1.2: clients "SHOULD NOT use the implicit grant"
// (the access token travels in the redirect URL); section 2.4: "The resource owner password credentials grant MUST NOT
// be used" (the client sees the user's password). OpenAPI 3.x names the grants in `flows` (`implicit`, `password`),
// Swagger 2.0 in `flow`.

import { getObject, getString, hasOwn, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import type { NativeRuleSpec, RuleExample } from "../../catalog/types.ts"

/** Where the scheme allows the grant (below the scheme); undefined when it does not. */
const grantPath = (scheme: unknown, flow: string): JsonPath | undefined => {
  if (getString(scheme, "type") !== "oauth2") return undefined
  if (getString(scheme, "flow") === flow) return ["flow"]
  const flows = getObject(scheme, "flows")
  return flows !== undefined && hasOwn(flows, flow) ? ["flows", flow] : undefined
}

const examples = (flow: string, extra: string): RuleExample[] => [
  {
    kind: "invalid",
    document: `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { ${flow}: { ${extra}scopes: {} } }\n`,
    messages: [`Security scheme "oauth" allows the "${flow}" flow`],
  },
  {
    kind: "valid",
    document:
      "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { authorizationCode: { authorizationUrl: 'https://auth.example.com/authorize', tokenUrl: 'https://auth.example.com/token', scopes: {} } }\n",
  },
]

const flowRule = (id: string, flow: string, summary: string, extra: string): NativeRuleSpec =>
  defineNativeRule({
    id,
    category: "security",
    families: ["openapi"],
    recommended: false,
    pack: "security",
    summary,
    rule: {
      messages: { allowed: "Security scheme {name} allows the {flow} flow" },
      kinds: ["oas:SecurityScheme"],
      visit(node, ctx) {
        const path = grantPath(node.value, flow)
        if (path !== undefined)
          ctx.report({ message: ctx.message("allowed", { name: quote(node.prop("name")), flow: quote(flow) }), path })
      },
    },
    examples: examples(flow, extra),
  })

export const oauthNoImplicit = flowRule(
  "security-oauth-no-implicit",
  "implicit",
  "No OAuth 2.0 security scheme allows the implicit flow",
  "authorizationUrl: 'https://auth.example.com/authorize', ",
)

export const oauthNoPassword = flowRule(
  "security-oauth-no-password",
  "password",
  "No OAuth 2.0 security scheme allows the resource owner password flow",
  "tokenUrl: 'https://auth.example.com/token', ",
)
