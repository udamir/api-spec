// `path-no-query`: no path holds a query string (Paths Object: the field name is "A relative path to an individual
// endpoint"; query parameters are Parameter Objects with `in: query`, and the path template ends before any `?`).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { pathsDocument } from "../support/operation.ts"
import { pathsTree } from "./keys.ts"

export const pathNoQuery = defineNativeRule({
  id: "path-no-query",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "No path holds a query string",
  rule: {
    messages: { query: "Path {path} contains a query string" },
    paths: {
      openapi: pathsTree((keys, ctx) => {
        for (const { key, at } of keys)
          if (key.includes("?")) ctx.report({ message: ctx.message("query", { path: quote(key) }), at })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets?sort=name: {}\n"),
      messages: ['Path "/pets?sort=name" contains a query string'],
    },
    { kind: "valid", document: pathsDocument("  /pets: {}\n") },
  ],
})
