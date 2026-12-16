// `parameter-in-required`: "When the step in context specifies a `workflowId`, then all parameters map to workflow
// inputs. In all other scenarios (e.g., a step specifies an `operationId`), the `in` field MUST be specified"
// (Parameter Object). A step that calls an operation (`operationId`, `operationPath`, 1.1 `channelPath`) passes its
// own parameters and its workflow's, inline or as Reusable Objects of `components/parameters`, so each has an `in`.

import {
  getArray,
  getString,
  isPlainObject,
  type JsonObject,
  type NodeView,
  type RuleContext,
} from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { objectItems, objectOf, resolvedItem, rootOf } from "../support.ts"

const callsOperation = (step: JsonObject): boolean =>
  step["workflowId"] === undefined &&
  (step["operationId"] !== undefined || step["operationPath"] !== undefined || step["channelPath"] !== undefined)

/** Reports the parameters of a list that have no `in`. */
const checkParameters = (node: NodeView, ctx: RuleContext<undefined>): void => {
  const root = rootOf(node)
  for (const [index, item] of (getArray(node.value, "parameters") ?? []).entries())
    if (isPlainObject(item)) {
      const parameter = resolvedItem(root, item)
      if (parameter !== undefined && parameter["in"] === undefined) {
        const name = getString(parameter, "name")
        const subject = name === undefined ? "Parameter" : `Parameter ${quote(name)}`
        ctx.report({ path: ["parameters", index], message: `${subject} has no "in", which an operation step needs` })
      }
    }
}

export const parameterInRequired = defineNativeRule({
  id: "parameter-in-required",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: 'Parameters passed to an operation have an "in"',
  rule: {
    kinds: ["arazzo:Step", "arazzo:Workflow"],
    visit(node, ctx) {
      const operation =
        node.kind === "arazzo:Step"
          ? callsOperation(objectOf(node))
          : objectItems(node.value, "steps").some((step) => callsOperation(step))
      if (operation) checkParameters(node, ctx)
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps: [{ stepId: find, operationId: findPet, parameters: [{ name: status, value: available }] }]\n",
      messages: ['Parameter "status" has no "in", which an operation step needs'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps:\n      - { stepId: find, operationId: findPet, parameters: [{ name: status, in: query, value: available }] }\n      - { stepId: pay, workflowId: pay, parameters: [{ name: amount, value: 1 }] }\n  - { workflowId: pay, steps: [{ stepId: a, operationId: x }] }\n",
    },
  ],
})
