// parameter-no-credential-in-url: no query or path parameter carries a credential. Parameters `in: query` and `in:
// path` are part of the URL, which servers, proxies and browsers record in logs and history (RFC 9110 section 17.9; RFC
// 6750 section 5.3: "Don't pass bearer tokens in page URLs"); credentials go in headers. The name decides: passwords,
// secrets, keys, tokens and session ids.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { looksLikeCredential } from "./names.ts"

const IN_URL: ReadonlySet<string> = new Set(["query", "path"])

export const noCredentialInUrl = defineNativeRule({
  id: "parameter-no-credential-in-url",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "No query or path parameter carries a credential",
  rule: {
    messages: { credential: "Parameter {name} in {in} looks like a credential" },
    kinds: ["oas:Parameter"],
    visit(node, ctx) {
      const name = getString(node.value, "name")
      const location = getString(node.value, "in")
      if (name === undefined || location === undefined || !IN_URL.has(location) || !looksLikeCredential(name)) return
      ctx.report({ message: ctx.message("credential", { name: quote(name), in: quote(location) }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: access_token, in: query, schema: { type: string } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['Parameter "access_token" in "query" looks like a credential'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: pageToken, in: query, schema: { type: string } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
