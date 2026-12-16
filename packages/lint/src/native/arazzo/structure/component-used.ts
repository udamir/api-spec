// `component-used` for Arazzo: "All objects defined within the components object will have no effect on the Arazzo
// Description unless they are explicitly referenced from properties outside the components object" (Components
// Object). Parameters and actions are referenced by `$components.<type>.<name>` runtime expressions (Reusable
// Objects), inputs by JSON Schema `$ref`s ("Input Objects MUST use standard JSON Schema referencing").

import { isPlainObject, toPointer, type JsonPath, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { unused } from "../../catalog/messages.ts"
import { componentUsage } from "../../shared/references/index.ts"
import { COMPONENT_TYPES, componentReference } from "../support.ts"

/** The `type/name` of every `$components.` expression written outside `components` (each value visited once). */
const expressionReferences = (root: Readonly<Record<string, unknown>>): Set<string> => {
  const found = new Set<string>()
  const seen = new Set<object>()
  const stack: unknown[] = Object.entries(root).flatMap(([key, value]) => (key === "components" ? [] : [value]))
  while (stack.length > 0) {
    const value = stack.pop()
    if (typeof value === "string") {
      const named = componentReference(value)
      if (named !== undefined) found.add(`${named.type}/${named.name}`)
    } else if (typeof value === "object" && value !== null && !seen.has(value)) {
      seen.add(value)
      const children: unknown[] = Object.values(value)
      stack.push(...children)
    }
  }
  return found
}

const report = (ctx: RuleContext<undefined>, at: JsonPath): void =>
  ctx.report({ at, message: unused("Component", `#${toPointer(at)}`) })

export const componentUsed = defineNativeRule({
  id: "component-used",
  category: "refs",
  families: ["arazzo"],
  recommended: true,
  summary: "Every reusable component is used",
  rule: {
    kinds: ["arazzo:Document"],
    visit(node, ctx) {
      const root = node.value
      if (!isPlainObject(root) || !isPlainObject(root["components"])) return
      const components = root["components"]
      const referenced = expressionReferences(root)
      for (const type of COMPONENT_TYPES) {
        const map = components[type]
        if (isPlainObject(map))
          for (const name of Object.keys(map))
            if (!referenced.has(`${type}/${name}`)) report(ctx, ["components", type, name])
      }
      for (const usage of componentUsage(root, [["components", "inputs"]]))
        if (usage.references === 0) report(ctx, usage.path)
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]\ncomponents:\n  parameters: { page: { name: page, in: query, value: 1 } }\n",
      messages: ['Component "#/components/parameters/page" is not used'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    inputs: { $ref: '#/components/inputs/paging' }\n    steps: [{ stepId: a, operationId: x, parameters: [{ reference: $components.parameters.page }] }]\ncomponents:\n  inputs: { paging: { type: object } }\n  parameters: { page: { name: page, in: query, value: 1 } }\n",
    },
  ],
})
