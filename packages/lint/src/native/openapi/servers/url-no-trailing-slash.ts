// `server-url-no-trailing-slash`: no server URL ends with "/" (Paths Object: "The path is appended … to the expanded
// URL from the Server Object's url field", and paths start with "/": a trailing slash doubles it).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { serverDocument, urlVisitor } from "./url.ts"

export const serverUrlNoTrailingSlash = defineNativeRule({
  id: "server-url-no-trailing-slash",
  category: "design",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  recommended: true,
  summary: "No server URL ends with a slash",
  rule: {
    messages: { trailing: 'Server URL {url} ends with "/"' },
    kinds: {
      "oas:Server": urlVisitor((url, ctx) => {
        if (url.length > 1 && url.endsWith("/"))
          ctx.report({ message: ctx.message("trailing", { url: quote(url) }), path: ["url"] })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: serverDocument("https://api.example.org/v1/"),
      messages: ['Server URL "https://api.example.org/v1/" ends with "/"'],
    },
    { kind: "valid", document: serverDocument("https://api.example.org/v1") },
  ],
})
