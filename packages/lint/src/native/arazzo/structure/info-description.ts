// `info-description` for Arazzo: the Info Object's `description` ("A description of the purpose of the workflows
// defined") is present and not empty.

import { getObject, isPlainObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { empty, missing } from "../../catalog/messages.ts"

export const infoDescription = defineNativeRule({
  id: "info-description",
  category: "docs",
  families: ["arazzo"],
  recommended: true,
  summary: "The Info object describes the API",
  rule: {
    kinds: ["arazzo:Document"],
    visit(node, ctx) {
      const info = getObject(node.value, "info")
      if (!isPlainObject(info)) return
      const description = info["description"]
      if (typeof description !== "string") ctx.report({ path: ["info"], message: missing("Info", "description") })
      else if (description.trim() === "")
        ctx.report({ path: ["info", "description"], message: empty("Info", "description") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]\n",
      messages: ['Info has no "description"'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1', description: Buying a pet }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]\n",
    },
  ],
})
