// `parameter-description`: every parameter has a description (Parameter Object `description`: "A brief description
// of the parameter").

import { defineNativeRule } from "../../catalog/define.ts"
import { missing, quote } from "../../catalog/messages.ts"
import { pathsDocument } from "../support/operation.ts"
import { onObjects } from "../../common/support/visit.ts"

const visit = onObjects((value, _node, ctx) => {
  const description = value["description"]
  if (typeof description !== "string" || description.trim() === "")
    ctx.report({ message: missing(`Parameter ${quote(value["name"])}`, "description") })
})

export const parameterDescription = defineNativeRule({
  id: "parameter-description",
  category: "docs",
  families: ["openapi"],
  recommended: false,
  summary: "Every parameter has a description",
  rule: { kinds: { "oas:Parameter": visit } },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets:\n    get:\n      parameters: [{ name: q, in: query }]\n      responses: {}\n"),
      messages: ['Parameter "q" has no "description"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets:\n    get:\n      parameters: [{ name: q, in: query, description: Search text }]\n      responses: {}\n",
      ),
    },
  ],
})
