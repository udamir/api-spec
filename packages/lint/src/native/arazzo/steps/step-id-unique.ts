// `step-id-unique`: "The stepId MUST be unique amongst all steps described in the workflow" (Step Object, `stepId`;
// case-sensitive). One set of ids per workflow; every step after the first with an id is reported.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { notUnique, quote } from "../../catalog/messages.ts"

export const stepIdUnique = defineNativeRule<Set<string>>({
  id: "step-id-unique",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Step IDs are unique in their workflow",
  rule: {
    kinds: ["arazzo:Step"],
    scope: "arazzo:Workflow",
    create: () => new Set<string>(),
    visit(node, ctx) {
      const id = getString(node.value, "stepId")
      if (id === undefined) return
      if (ctx.state.has(id)) {
        const workflow = getString(node.parent("arazzo:Workflow")?.value, "workflowId")
        const where = workflow === undefined ? "" : ` in workflow ${quote(workflow)}`
        ctx.report({ path: ["stepId"], message: `${notUnique("Step ID", id)}${where}` })
      }
      ctx.state.add(id)
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps: [{ stepId: find, operationId: x }, { stepId: find, operationId: y }]\n",
      messages: ['Step ID "find" is not unique in workflow "buy"'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - { workflowId: buy, steps: [{ stepId: find, operationId: x }] }\n  - { workflowId: sell, steps: [{ stepId: find, operationId: y }] }\n",
    },
  ],
})
