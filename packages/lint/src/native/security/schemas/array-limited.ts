// schema-array-limited: an array the API accepts has a maximum number of items (JSON Schema validation `maxItems`);
// without it a client can send any number. Request side only.

import { defineNativeRule } from "../../catalog/define.ts"
import { allows, has } from "../support/schemas.ts"
import { INPUT_TARGETS, isInput } from "./input.ts"

export const arrayLimited = defineNativeRule({
  id: "schema-array-limited",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Arrays the API accepts have a maximum number of items",
  rule: {
    messages: { unlimited: 'Array schema has no "maxItems"' },
    ...INPUT_TARGETS,
    when: isInput,
    visit(node, ctx) {
      if (allows(node.value, "array") && !has(node.value, "maxItems")) ctx.report({ message: ctx.message("unlimited") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    post:\n      requestBody: { content: { application/json: { schema: { type: array, items: { type: integer } } } } }\n      responses: { '200': { description: ok } }\n",
      messages: ['Array schema has no "maxItems"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    post:\n      requestBody: { content: { application/json: { schema: { type: array, maxItems: 50, items: { type: integer } } } } }\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
