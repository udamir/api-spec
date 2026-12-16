// schema-string-constrained: a string the API accepts has a shape: JSON Schema validation `format`, `pattern`, `enum`
// or `const`. A free-form string reaches the implementation unchecked (injection through unvalidated input). Request
// side only.

import { defineNativeRule } from "../../catalog/define.ts"
import { allows, has, isEnumerated } from "../support/schemas.ts"
import { INPUT_TARGETS, isInput } from "./input.ts"

export const stringConstrained = defineNativeRule({
  id: "schema-string-constrained",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Strings the API accepts have a format, a pattern or known values",
  rule: {
    messages: { unconstrained: 'String schema has neither "format", "pattern", "enum" nor "const"' },
    ...INPUT_TARGETS,
    when: isInput,
    visit(node, ctx) {
      const schema = node.value
      if (allows(schema, "string") && !has(schema, "format") && !has(schema, "pattern") && !isEnumerated(schema))
        ctx.report({ message: ctx.message("unconstrained") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: q, in: query, schema: { type: string } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['String schema has neither "format", "pattern", "enum" nor "const"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: q, in: query, schema: { type: string, pattern: '^[a-z]+$' } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
