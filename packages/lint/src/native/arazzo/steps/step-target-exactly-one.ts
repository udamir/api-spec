// `step-target-exactly-one`: a step calls one operation or workflow. `operationId`, `operationPath` and `workflowId`
// are "mutually exclusive" (Step Object), and 1.1 adds `channelPath` to them; a step with none of them calls nothing.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote, quoteList } from "../../catalog/messages.ts"
import { minorOf, objectOf, rootOf } from "../support.ts"

const TARGETS = [
  ["operationId", "operationPath", "workflowId"],
  ["operationId", "operationPath", "channelPath", "workflowId"],
] as const

export const stepTargetExactlyOne = defineNativeRule({
  id: "step-target-exactly-one",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Every step names exactly one operation, channel or workflow",
  rule: {
    kinds: ["arazzo:Step"],
    visit(node, ctx) {
      const value = objectOf(node)
      const targets: readonly string[] = TARGETS[minorOf(rootOf(node))]
      const set = targets.filter((key) => value[key] !== undefined)
      if (set.length === 1) return
      const id = getString(value, "stepId")
      const subject = id === undefined ? "Step" : `Step ${quote(id)}`
      ctx.report({
        message:
          set.length === 0
            ? `${subject} has none of ${quoteList(targets)}`
            : `${subject} has more than one of ${quoteList(set, "and")}`,
      })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - { workflowId: buy, steps: [{ stepId: find, operationId: findPet, workflowId: other }] }\n  - { workflowId: other, steps: [{ stepId: a, operationId: x }] }\n",
      messages: ['Step "find" has more than one of "operationId" and "workflowId"'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - { workflowId: buy, steps: [{ stepId: find, operationId: findPet }, { stepId: other, workflowId: other }] }\n  - { workflowId: other, steps: [{ stepId: a, operationPath: '{$sourceDescriptions.api.url}#/paths/~1pets/get' }] }\n",
    },
  ],
})
