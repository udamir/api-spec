// parameter-url-input: a parameter that takes a URL restricts it to known values. A server that fetches a URL a client
// gave can be made to reach internal hosts (server-side request forgery); an allow-list in the contract (`enum`,
// `const` or a `pattern`) documents and checks the hosts it may reach. A parameter takes a URL by its schema's `format`
// (`uri`, `uri-reference`, `iri`, `iri-reference`, `url`) or by its name (`callbackUrl`, `redirect_uri`).

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { has, isEnumerated, parameterSchema } from "../support/schemas.ts"
import { looksLikeUrl } from "./names.ts"

const URL_FORMATS: ReadonlySet<string> = new Set(["iri", "iri-reference", "uri", "uri-reference", "url"])

export const urlInput = defineNativeRule({
  id: "parameter-url-input",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Parameters that take a URL restrict it to an allow-list",
  rule: {
    messages: { open: 'Parameter {name} accepts any URL; restrict it with "enum" or "pattern"' },
    kinds: ["oas:Parameter"],
    visit(node, ctx) {
      const name = getString(node.value, "name")
      if (name === undefined) return
      const schema = parameterSchema(node.parent("oas:Document")?.value, node.value)
      const format = getString(schema, "format")
      if (!(format !== undefined && URL_FORMATS.has(format)) && !looksLikeUrl(name)) return
      if (!isEnumerated(schema) && !has(schema, "pattern"))
        ctx.report({ message: ctx.message("open", { name: quote(name) }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /hooks:\n    post:\n      parameters: [{ name: callbackUrl, in: query, schema: { type: string, format: uri } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['Parameter "callbackUrl" accepts any URL; restrict it with "enum" or "pattern"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /hooks:\n    post:\n      parameters: [{ name: callbackUrl, in: query, schema: { type: string, format: uri, pattern: '^https://hooks\\\\.example\\\\.com/' } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
