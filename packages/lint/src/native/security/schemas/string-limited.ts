// schema-string-limited: a string the API accepts has a maximum length, or is one of known values. JSON Schema
// validation `maxLength`, `enum` and `const` bound it; without them a client can send input of any size. Request side
// only.

import { defineNativeRule } from "../../catalog/define.ts"
import { allows, has, isEnumerated } from "../support/schemas.ts"
import { INPUT_TARGETS, isInput } from "./input.ts"

export const stringLimited = defineNativeRule({
  id: "schema-string-limited",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Strings the API accepts have a maximum length",
  rule: {
    messages: { unlimited: 'String schema has neither "maxLength", "enum" nor "const"' },
    ...INPUT_TARGETS,
    when: isInput,
    visit(node, ctx) {
      const schema = node.value
      if (allows(schema, "string") && !has(schema, "maxLength") && !isEnumerated(schema))
        ctx.report({ message: ctx.message("unlimited") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: q, in: query, schema: { type: string } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['String schema has neither "maxLength", "enum" nor "const"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: q, in: query, schema: { type: string, maxLength: 100 } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
