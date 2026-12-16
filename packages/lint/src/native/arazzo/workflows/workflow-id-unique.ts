// `workflow-id-unique`: "The id MUST be unique amongst all workflows described in the Arazzo Description" (Workflow
// Object, `workflowId`; case-sensitive). Every workflow after the first with an id is reported.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { notUnique } from "../../catalog/messages.ts"

export const workflowIdUnique = defineNativeRule<Set<string>>({
  id: "workflow-id-unique",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Workflow IDs are unique in the document",
  rule: {
    kinds: ["arazzo:Workflow"],
    create: () => new Set<string>(),
    visit(node, ctx) {
      const id = getString(node.value, "workflowId")
      if (id === undefined) return
      if (ctx.state.has(id)) ctx.report({ path: ["workflowId"], message: notUnique("Workflow ID", id) })
      ctx.state.add(id)
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - { workflowId: buy, steps: [{ stepId: a, operationId: x }] }\n  - { workflowId: buy, steps: [{ stepId: a, operationId: y }] }\n",
      messages: ['Workflow ID "buy" is not unique'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - { workflowId: buy, steps: [{ stepId: a, operationId: x }] }\n  - { workflowId: Buy, steps: [{ stepId: a, operationId: y }] }\n",
    },
  ],
})
