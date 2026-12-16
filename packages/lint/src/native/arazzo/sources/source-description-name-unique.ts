// `source-description-name-unique`: a source description's `name` is "A unique name for the source description"
// (Source Description Object). Every source description after the first with a name is reported.

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { notUnique } from "../../catalog/messages.ts"

export const sourceDescriptionNameUnique = defineNativeRule<Set<string>>({
  id: "source-description-name-unique",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Source description names are unique in the document",
  rule: {
    kinds: ["arazzo:SourceDescription"],
    create: () => new Set<string>(),
    visit(node, ctx) {
      const name = getString(node.value, "name")
      if (name === undefined) return
      if (ctx.state.has(name)) ctx.report({ path: ["name"], message: notUnique("Source description name", name) })
      ctx.state.add(name)
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: a.yaml }, { name: api, url: b.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: $sourceDescriptions.api.x }] }]\n",
      messages: ['Source description name "api" is not unique'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: pets, url: a.yaml }, { name: stores, url: b.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: $sourceDescriptions.pets.x }] }]\n",
    },
  ],
})
