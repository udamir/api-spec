// security-scheme-urls-https: the endpoints a security scheme names use https. Credentials and tokens pass through
// them: OAuth 2.0 requires TLS at the authorization and token endpoints (RFC 6749 sections 3.1 and 3.2), and OpenID
// Connect discovery documents are fetched over TLS. The URLs: OpenAPI 3.x `openIdConnectUrl`, 3.2 `oauth2MetadataUrl`,
// and per OAuth flow `authorizationUrl`, `tokenUrl`, `refreshUrl` and 3.2 `deviceAuthorizationUrl`; Swagger 2.0
// `authorizationUrl` and `tokenUrl` on the scheme. A relative URL is resolved against the server's: not reported.

import { getObject, getString, isObject, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { isUnencryptedUrl } from "../support/urls.ts"

const SCHEME_URLS = ["authorizationUrl", "tokenUrl", "openIdConnectUrl", "oauth2MetadataUrl"]
const FLOW_URLS = ["authorizationUrl", "tokenUrl", "refreshUrl", "deviceAuthorizationUrl"]

/** Every URL member of the scheme and of its flows, with its path below the scheme. */
const urlsOf = (scheme: unknown): (readonly [JsonPath, string])[] => {
  const found: (readonly [JsonPath, string])[] = []
  const collect = (owner: unknown, members: readonly string[], base: JsonPath): void => {
    for (const member of members) {
      const url = getString(owner, member)
      if (url !== undefined) found.push([[...base, member], url])
    }
  }
  collect(scheme, SCHEME_URLS, [])
  for (const [flow, value] of Object.entries(getObject(scheme, "flows") ?? {}))
    if (isObject(value)) collect(value, FLOW_URLS, ["flows", flow])
  return found
}

export const schemeUrlsHttps = defineNativeRule({
  id: "security-scheme-urls-https",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "The authorization, token and discovery URLs of security schemes use https",
  rule: {
    messages: { insecure: "URL {url} of security scheme {name} does not use https" },
    kinds: ["oas:SecurityScheme"],
    visit(node, ctx) {
      const name = quote(node.prop("name"))
      for (const [path, url] of urlsOf(node.value))
        if (isUnencryptedUrl(url)) ctx.report({ message: ctx.message("insecure", { url: quote(url), name }), path })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { clientCredentials: { tokenUrl: 'http://auth.example.com/token', scopes: {} } }\n",
      messages: ['URL "http://auth.example.com/token" of security scheme "oauth" does not use https'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: {} } }\n",
    },
  ],
})
