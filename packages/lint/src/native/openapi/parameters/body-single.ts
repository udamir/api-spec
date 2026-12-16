// `parameter-body-single`: an OpenAPI 2.0 operation has at most one body parameter (Parameter Object, "Body": "There
// can be one "body" parameter at most"). The parameters of the path item count where the operation does not override
// them.

import type { NodeView, RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { effectiveParameters, operationName, swaggerDocument } from "../support/operation.ts"

const visit = (node: NodeView, ctx: RuleContext<RootState>): void => {
  const bodies = effectiveParameters(ctx.state.root, node).filter((item) => item.in === "body")
  if (bodies.length > 1) ctx.report({ message: ctx.message("several", { operation: operationName(node) }) })
}

export const parameterBodySingle = defineNativeRule<RootState>({
  id: "parameter-body-single",
  category: "spec",
  families: ["openapi"],
  versions: ["oas2"],
  recommended: true,
  summary: "An operation has at most one body parameter",
  rule: {
    messages: { several: "Operation {operation} has more than one body parameter" },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: swaggerDocument(
        "  /pets:\n    post:\n      parameters: [{ name: a, in: body, schema: {} }, { name: b, in: body, schema: {} }]\n      responses: { '200': { description: ok } }\n",
      ),
      messages: ['Operation "POST /pets" has more than one body parameter'],
    },
    {
      kind: "valid",
      document: swaggerDocument(
        "  /pets:\n    post:\n      parameters: [{ name: a, in: body, schema: {} }]\n      responses: { '200': { description: ok } }\n",
      ),
    },
  ],
})
