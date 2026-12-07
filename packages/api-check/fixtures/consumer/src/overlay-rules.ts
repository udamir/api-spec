// A third party's rule module for its own format (`overlay/aspec-lint.yaml` names it): a kind rule on the provider's
// kinds and a path rule for the provider's family, written against `@api-spec/lint/rule` only.

import { defineRule } from "@api-spec/lint/rule"

export const actionNames = defineRule({
  id: "overlay-action-names",
  severity: "warn",
  description: "Overlay actions have a name.",
  kinds: ["ovl:Action"],
  visit(node, ctx) {
    if (node.prop("name") === undefined) ctx.report({ message: `${node.kind} of ${node.family} ${node.version} has no name` })
  },
})

export const removeTargets = defineRule({
  id: "overlay-remove-targets",
  severity: "error",
  families: ["overlay"],
  paths: {
    overlay: {
      "/actions": {
        "/*": {
          "/remove": { visit: (node, ctx) => void (node.value === true && ctx.report({ message: "An action removes a node" })) },
        },
      },
    },
  },
})

export default [actionNames, removeTargets]
