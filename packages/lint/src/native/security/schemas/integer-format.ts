// schema-integer-format: an integer the API accepts names its size, the OpenAPI formats `int32` or `int64` (OpenAPI
// "Data Types"); without one, implementations disagree on the range and overflow. Request side only.

import { getProp } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { allows } from "../support/schemas.ts"
import { INPUT_TARGETS, isInput } from "./input.ts"

const SIZES: readonly unknown[] = ["int32", "int64"]

export const integerFormat = defineNativeRule({
  id: "schema-integer-format",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Integers the API accepts have the format int32 or int64",
  rule: {
    messages: { size: 'Integer schema has neither the format "int32" nor "int64"' },
    ...INPUT_TARGETS,
    when: isInput,
    visit(node, ctx) {
      if (allows(node.value, "integer") && !SIZES.includes(getProp(node.value, "format")))
        ctx.report({ message: ctx.message("size") })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100 } }]\n      responses: { '200': { description: ok } }\n",
      messages: ['Integer schema has neither the format "int32" nor "int64"'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      parameters: [{ name: limit, in: query, schema: { type: integer, format: int32, minimum: 1, maximum: 100 } }]\n      responses: { '200': { description: ok } }\n",
    },
  ],
})
