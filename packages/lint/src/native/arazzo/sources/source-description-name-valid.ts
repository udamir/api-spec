// `source-description-name-valid`: a source description's `name` "SHOULD conform to the regular expression
// `[A-Za-z0-9_\-]+`" (Source Description Object); runtime expressions name a source description with this syntax
// (`source-name = identifier-strict` in 1.1).

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"

const NAME = /^[A-Za-z0-9_-]+$/u

export const sourceDescriptionNameValid = defineNativeRule({
  id: "source-description-name-valid",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Source description names have only letters, digits, hyphens and underscores",
  rule: {
    kinds: ["arazzo:SourceDescription"],
    visit(node, ctx) {
      const name = getString(node.value, "name")
      if (name !== undefined && !NAME.test(name))
        ctx.report({
          path: ["name"],
          message: `Source description name ${quote(name)} has characters other than letters, digits, "-" and "_"`,
        })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: pet.store, url: a.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]\n",
      messages: ['Source description name "pet.store" has characters other than letters, digits, "-" and "_"'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: pet_store-v2, url: a.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]\n",
    },
  ],
})
