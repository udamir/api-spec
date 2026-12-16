// `output-name-valid`: the names of workflow and step `outputs` "MUST use keys that match the regular expression:
// `^[a-zA-Z0-9\.\-_]+$`" (Workflow Object, Step Object).

import { getObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { noMatch } from "../../catalog/messages.ts"

const NAME = /^[a-zA-Z0-9.\-_]+$/u

export const outputNameValid = defineNativeRule({
  id: "output-name-valid",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Output names have only letters, digits, dots, hyphens and underscores",
  rule: {
    kinds: ["arazzo:Workflow", "arazzo:Step"],
    visit(node, ctx) {
      for (const name of Object.keys(getObject(node.value, "outputs") ?? {}))
        if (!NAME.test(name))
          ctx.report({ path: ["outputs", name], message: noMatch("Output name", name, "^[a-zA-Z0-9._-]+$") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps: [{ stepId: a, operationId: x, outputs: { pet id: $response.body } }]\n",
      messages: ['Output name "pet id" does not match "^[a-zA-Z0-9._-]+$"'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    outputs: { pet.id: $steps.a.outputs.pet_id }\n    steps: [{ stepId: a, operationId: x, outputs: { pet_id: $response.body } }]\n",
    },
  ],
})
