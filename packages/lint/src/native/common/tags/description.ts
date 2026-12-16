// `tag-description`: every tag describes what its operations have in common (the Tag Object's `description`).

import { defineNativeRule } from "../../catalog/define.ts"
import { missing, quote } from "../../catalog/messages.ts"
import { onObjects } from "../support/visit.ts"

const visit = onObjects((value, _node, ctx) => {
  const description = value["description"]
  if (typeof description === "string" && description.trim() !== "") return
  const name = value["name"]
  ctx.report({ message: missing(typeof name === "string" ? `Tag ${quote(name)}` : "Tag", "description") })
})

export const tagDescription = defineNativeRule({
  id: "tag-description",
  category: "docs",
  families: ["openapi", "asyncapi"],
  recommended: false,
  summary: "Every tag has a description",
  rule: { kinds: { "oas:Tag": visit, "asyncapi:Tag": visit } },
  examples: [
    {
      kind: "invalid",
      document: "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ntags:\n  - name: pets\n",
      messages: ['Tag "pets" has no "description"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ntags:\n  - name: pets\n    description: Pets\n",
    },
  ],
})
