// `parameter-path-declared`: every variable of a path template has a path parameter in each operation of the path
// (Paths Object: "each template expression in the path MUST correspond to a path parameter that is included in the
// Path Item itself and/or in each of the Path Item's Operations"). Only the templates of `paths` are checked:
// callback and webhook keys are no path templates.

import type { NodeView, RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { templateVariables } from "../../shared/paths/index.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { effectiveParameters, operationName, pathsDocument } from "../support/operation.ts"

const visit = (node: NodeView, ctx: RuleContext<RootState>): void => {
  const pathItem = node.parent("oas:PathItem")
  const template = pathItem?.key
  if (pathItem?.path.length !== 2 || pathItem.path[0] !== "paths" || typeof template !== "string") return
  const parameters = effectiveParameters(ctx.state.root, node).filter((item) => item.in === "path")
  for (const name of new Set(templateVariables(template)))
    if (!parameters.some((item) => item.name === name))
      ctx.report({ message: ctx.message("undeclared", { operation: operationName(node), name: quote(name) }) })
}

export const parameterPathDeclared = defineNativeRule<RootState>({
  id: "parameter-path-declared",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every variable of a path template has a path parameter in each operation of the path",
  rule: {
    messages: { undeclared: "Operation {operation} has no path parameter {name}" },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets/{id}:\n    get: { responses: {} }\n"),
      messages: ['Operation "GET /pets/{id}" has no path parameter "id"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets/{id}:\n    parameters: [{ name: id, in: path, required: true }]\n    get: { responses: {} }\n",
      ),
    },
  ],
})
