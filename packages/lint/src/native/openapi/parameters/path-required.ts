// `parameter-path-required`: every path parameter is required (Parameter Object `required`: "If the parameter location
// is "path", this field is REQUIRED and its value MUST be true").

import { isPlainObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { pathsDocument } from "../support/operation.ts"

const visit = (node: NodeView, ctx: RuleContext): void => {
  if (!isPlainObject(node.value) || node.value["in"] !== "path" || node.value["required"] === true) return
  ctx.report({ message: ctx.message("optional", { name: quote(node.value["name"]) }) })
}

export const parameterPathRequired = defineNativeRule({
  id: "parameter-path-required",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every path parameter is required",
  rule: {
    messages: { optional: 'Path parameter {name} has no "required: true"' },
    kinds: { "oas:Parameter": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument(
        "  /pets/{id}:\n    get:\n      parameters: [{ name: id, in: path }]\n      responses: {}\n",
      ),
      messages: ['Path parameter "id" has no "required: true"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets/{id}:\n    get:\n      parameters: [{ name: id, in: path, required: true }]\n      responses: {}\n",
      ),
    },
  ],
})
