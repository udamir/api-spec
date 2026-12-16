// schema-integer-limited: an integer the API accepts has a lower and an upper bound (JSON Schema validation `minimum`
// or `exclusiveMinimum`, `maximum` or `exclusiveMaximum`; in OpenAPI 3.0 and Swagger 2.0 the exclusive forms are
// booleans that modify `minimum` and `maximum`), or is one of known values. Unbounded numbers reach page sizes,
// quantities and offsets. Request side only.

import { getProp } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { allows, has, isEnumerated } from "../support/schemas.ts"
import { INPUT_TARGETS, isInput } from "./input.ts"

const bounded = (schema: unknown, inclusive: string, exclusive: string): boolean =>
  has(schema, inclusive) || typeof getProp(schema, exclusive) === "number"

export const integerLimited = defineNativeRule({
  id: "schema-integer-limited",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Integers the API accepts have a minimum and a maximum",
  rule: {
    messages: {
      neither: 'Integer schema has neither "minimum" nor "maximum"',
      minimum: 'Integer schema has no "minimum"',
      maximum: 'Integer schema has no "maximum"',
    },
    ...INPUT_TARGETS,
    when: isInput,
    visit(node, ctx) {
      const schema = node.value
      if (!allows(schema, "integer") || isEnumerated(schema)) return
      const low = bounded(schema, "minimum", "exclusiveMinimum")
      const high = bounded(schema, "maximum", "exclusiveMaximum")
      if (low && high) return
      ctx.report({ message: ctx.message(low ? "maximum" : high ? "minimum" : "neither") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: limit, in: query, schema: { type: integer, format: int32, minimum: 1 } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['Integer schema has no "maximum"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: limit, in: query, schema: { type: integer, format: int32, minimum: 1, maximum: 100 } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
