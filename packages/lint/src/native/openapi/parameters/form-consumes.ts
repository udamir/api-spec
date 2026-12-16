// `parameter-form-consumes`: an OpenAPI 2.0 operation with form parameters consumes a form media type (Parameter
// Object, "Form": "Used to describe the payload of an HTTP request when either application/x-www-form-urlencoded,
// multipart/form-data or both are used as the content type of the request (in Swagger's definition, the consumes
// property of an operation)"). The operation's `consumes` replaces the document's.

import { getProp, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { effectiveParameters, operationName, swaggerDocument } from "../support/operation.ts"

const FORMS = ["application/x-www-form-urlencoded", "multipart/form-data"]

/** True when a media type of the list is a form type (parameters after `;` ignored, case-insensitive). */
const hasForm = (consumes: unknown): boolean =>
  Array.isArray(consumes) &&
  consumes.some((type) => typeof type === "string" && FORMS.includes(type.replace(/;.*$/s, "").trim().toLowerCase()))

const visit = (node: NodeView, ctx: RuleContext<RootState>): void => {
  if (!effectiveParameters(ctx.state.root, node).some((item) => item.in === "formData")) return
  const consumes = getProp(node.value, "consumes") ?? getProp(ctx.state.root, "consumes")
  if (!hasForm(consumes)) ctx.report({ message: ctx.message("noForm", { operation: operationName(node) }) })
}

export const parameterFormConsumes = defineNativeRule<RootState>({
  id: "parameter-form-consumes",
  category: "spec",
  families: ["openapi"],
  versions: ["oas2"],
  recommended: true,
  summary: "An operation with form parameters consumes a form media type",
  rule: {
    messages: { noForm: 'Operation {operation} has form parameters but no form media type in "consumes"' },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: swaggerDocument(
        "  /pets:\n    post:\n      consumes: [application/json]\n      parameters: [{ name: a, in: formData, type: string }]\n      responses: { '200': { description: ok } }\n",
      ),
      messages: ['Operation "POST /pets" has form parameters but no form media type in "consumes"'],
    },
    {
      kind: "valid",
      document: swaggerDocument(
        "  /pets:\n    post:\n      consumes: [multipart/form-data]\n      parameters: [{ name: a, in: formData, type: string }]\n      responses: { '200': { description: ok } }\n",
      ),
    },
  ],
})
