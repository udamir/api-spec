// `path-no-trailing-slash`: no path ends with "/" (other than the root path "/"): `/pets` and `/pets/` are different
// templates that most servers treat as one resource.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { pathsDocument } from "../support/operation.ts"
import { pathsTree } from "./keys.ts"

export const pathNoTrailingSlash = defineNativeRule({
  id: "path-no-trailing-slash",
  category: "design",
  families: ["openapi"],
  recommended: true,
  summary: "No path ends with a slash",
  rule: {
    messages: { trailing: 'Path {path} ends with "/"' },
    paths: {
      openapi: pathsTree((keys, ctx) => {
        for (const { key, at } of keys)
          if (key.length > 1 && key.endsWith("/"))
            ctx.report({ message: ctx.message("trailing", { path: quote(key) }), at })
      }),
    },
  },
  examples: [
    { kind: "invalid", document: pathsDocument("  /pets/: {}\n"), messages: ['Path "/pets/" ends with "/"'] },
    { kind: "valid", document: pathsDocument("  /: {}\n  /pets: {}\n") },
  ],
})
