// server-url-https: the API is served over https (RFC 9110 section 4.2.2), so credentials, tokens and data are
// encrypted in transit. OpenAPI 3.x: every Server Object's `url`, with its variables replaced by their defaults (a
// relative URL is resolved against the document's own URL: not reported); Swagger 2.0: every scheme of the document's
// `schemes` other than https or wss. With the option `allowLocal`, servers on the local machine are not reported.

import {
  getArray,
  getObject,
  getProp,
  getString,
  isString,
  type NodeView,
  type RuleContext,
} from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { isLocalHost, isUnencryptedUrl } from "../support/urls.ts"

type Options = { readonly allowLocal: boolean }

/** The server URL with each `{name}` replaced by the default of the server variable `name` (others kept). */
const expand = (url: string, server: unknown): string => {
  const variables = getObject(server, "variables")
  return url.replace(/\{([^{}]*)\}/g, (text, name: string) => getString(getProp(variables, name), "default") ?? text)
}

const reportable = (url: string, options: Options): boolean =>
  isUnencryptedUrl(url) && !(options.allowLocal && isLocalHost(url))

const message = (ctx: RuleContext<undefined, Options>, url: string): string =>
  ctx.message("insecure", { url: quote(url) })

/** A Server Object of OpenAPI 3.x. */
const visitServer = (node: NodeView, ctx: RuleContext<undefined, Options>): void => {
  const written = getString(node.value, "url")
  if (written === undefined) return
  const url = expand(written, node.value)
  if (reportable(url, ctx.options)) ctx.report({ message: message(ctx, url), path: ["url"] })
}

/** The `schemes`, `host` and `basePath` of a Swagger 2.0 document. */
const visitDocument = (node: NodeView, ctx: RuleContext<undefined, Options>): void => {
  if (node.version !== "oas2") return
  const location = `${getString(node.value, "host") ?? ""}${getString(node.value, "basePath") ?? ""}`
  for (const [index, scheme] of (getArray(node.value, "schemes") ?? []).entries()) {
    if (!isString(scheme)) continue
    const url = `${scheme}://${location}`
    if (reportable(url, ctx.options)) ctx.report({ message: message(ctx, url), path: ["schemes", index] })
  }
}

export const serverUrlHttps = defineNativeRule<undefined, Options>({
  id: "server-url-https",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Server URLs use https",
  options: {
    allowLocal: {
      type: "boolean",
      default: false,
      summary: "Servers on localhost, 127.0.0.1 or [::1] are not reported",
    },
  },
  rule: {
    messages: { insecure: "Server URL {url} does not use https" },
    kinds: { "oas:Server": visitServer, "oas:Document": visitDocument },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nservers: [{ url: 'http://api.example.com/v1' }]\npaths: {}\n",
      messages: ['Server URL "http://api.example.com/v1" does not use https'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nservers: [{ url: 'https://api.example.com/v1' }]\npaths: {}\n",
    },
    {
      kind: "valid",
      options: { allowLocal: true },
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nservers: [{ url: 'http://localhost:8080' }]\npaths: {}\n",
    },
  ],
})
