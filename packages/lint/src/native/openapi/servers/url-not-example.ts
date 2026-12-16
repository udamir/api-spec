// `server-url-not-example`: no server URL points to a domain reserved for examples (RFC 2606 and RFC 6761:
// `example.com`, `example.net`, `example.org` with their subdomains, and the `.example` top-level domain), which no
// deployed API runs on.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { serverDocument, urlVisitor } from "./url.ts"

const EXAMPLE_HOST = /(?:^|\.)(?:example\.(?:com|net|org)|example)$/

/** The host of a URL (scheme, credentials, port and path removed), lower-case. */
const hostOf = (url: string): string =>
  url
    .replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//i, "")
    .replace(/^[^/?#@]*@/, "")
    .replace(/[/?#:].*$/s, "")
    .toLowerCase()

export const serverUrlNotExample = defineNativeRule({
  id: "server-url-not-example",
  category: "design",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  recommended: false,
  summary: "No server URL points to a domain reserved for examples",
  rule: {
    messages: { example: "Server URL {url} points to an example domain" },
    kinds: {
      "oas:Server": urlVisitor((url, ctx) => {
        if (EXAMPLE_HOST.test(hostOf(url)))
          ctx.report({ message: ctx.message("example", { url: quote(url) }), path: ["url"] })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: serverDocument("https://api.example.com/v1"),
      messages: ['Server URL "https://api.example.com/v1" points to an example domain'],
    },
    { kind: "valid", document: serverDocument("https://api.petstore.io/v1") },
  ],
})
