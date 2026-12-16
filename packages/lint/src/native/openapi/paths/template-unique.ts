// `path-template-unique`: no two paths are the same template with other variable names (Paths Object: "Templated paths
// with the same hierarchy but different templated names MUST NOT exist as they are identical"). Each later one is
// reported.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { templateKey } from "../../shared/paths/index.ts"
import { pathsDocument } from "../support/operation.ts"
import { pathsTree } from "./keys.ts"

export const pathTemplateUnique = defineNativeRule({
  id: "path-template-unique",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "No two paths are the same template with other variable names",
  rule: {
    messages: { same: "Path {path} is the same as {other} with other variable names" },
    paths: {
      openapi: pathsTree((keys, ctx) => {
        const first = new Map<string, string>()
        for (const { key, at } of keys) {
          const template = templateKey(key)
          const other = first.get(template)
          if (other === undefined) first.set(template, key)
          else ctx.report({ message: ctx.message("same", { path: quote(key), other: quote(other) }), at })
        }
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets/{id}: {}\n  /pets/{name}: {}\n"),
      messages: ['Path "/pets/{name}" is the same as "/pets/{id}" with other variable names'],
    },
    { kind: "valid", document: pathsDocument("  /pets/{id}: {}\n  /pets/{id}/toys: {}\n") },
  ],
})
