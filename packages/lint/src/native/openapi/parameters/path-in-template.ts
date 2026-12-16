// `parameter-path-in-template`: every path parameter names a variable of its path's template (Parameter Object `name`:
// "If in is "path", the name field MUST correspond to a template expression occurring within the path field in the
// Paths Object"). Parameters of path items and operations under `paths`, and the parameters they refer to.

import type { NodeView, RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { templateVariables } from "../../shared/paths/index.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { parameterItems, pathsDocument } from "../support/operation.ts"

/** The template of the path item the owner (a path item or an operation under `paths`) belongs to. */
const templateOf = (node: NodeView): string | undefined => {
  const pathItem =
    node.kind === "oas:PathItem" ? { key: node.key, path: node.writtenPath } : node.parent("oas:PathItem")
  return pathItem?.path.length === 2 && pathItem.path[0] === "paths" && typeof pathItem.key === "string"
    ? pathItem.key
    : undefined
}

const visit = (node: NodeView, ctx: RuleContext<RootState>): void => {
  const template = templateOf(node)
  if (template === undefined) return
  const variables = new Set(templateVariables(template))
  for (const item of parameterItems(ctx.state.root, node.value, node.writtenPath))
    if (item.in === "path" && typeof item.name === "string" && !variables.has(item.name))
      ctx.report({ message: ctx.message("unused", { name: quote(item.name), path: quote(template) }), at: item.at })
}

export const parameterPathInTemplate = defineNativeRule<RootState>({
  id: "parameter-path-in-template",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every path parameter names a variable of its path's template",
  rule: {
    messages: { unused: "Path parameter {name} does not appear in {path}" },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:PathItem": visit, "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument(
        "  /pets:\n    get:\n      parameters: [{ name: id, in: path, required: true }]\n      responses: {}\n",
      ),
      messages: ['Path parameter "id" does not appear in "/pets"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets/{id}:\n    get:\n      parameters: [{ name: id, in: path, required: true }]\n      responses: {}\n",
      ),
    },
  ],
})
