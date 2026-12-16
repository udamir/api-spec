// `schema-range-consistent`: a schema's lower bounds are not greater than its upper bounds (`minimum` and `maximum`,
// `exclusiveMinimum` and `exclusiveMaximum` as numbers, `minLength` and `maxLength`, `minItems` and `maxItems`,
// `minProperties` and `maxProperties`, `minContains` and `maxContains`): with a lower bound above the upper one no
// value is valid.

import { defineNativeRule } from "../../catalog/define.ts"
import { schemaDocument, schemaKinds } from "../support/schema.ts"

const PAIRS: readonly (readonly [string, string])[] = [
  ["minimum", "maximum"],
  ["exclusiveMinimum", "exclusiveMaximum"],
  ["minLength", "maxLength"],
  ["minItems", "maxItems"],
  ["minProperties", "maxProperties"],
  ["minContains", "maxContains"],
]

export const schemaRangeConsistent = defineNativeRule({
  id: "schema-range-consistent",
  category: "spec",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "A schema's lower bounds are not greater than its upper bounds",
  rule: {
    messages: { inverted: '"{low}" {lowValue} is greater than "{high}" {highValue}' },
    kinds: schemaKinds((schema, _node, ctx) => {
      for (const [low, high] of PAIRS) {
        const lowValue = schema[low]
        const highValue = schema[high]
        if (typeof lowValue === "number" && typeof highValue === "number" && lowValue > highValue)
          ctx.report({
            message: ctx.message("inverted", { low, lowValue, high, highValue }),
            path: [low],
          })
      }
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ type: string, minLength: 5, maxLength: 3 }"),
      messages: ['"minLength" 5 is greater than "maxLength" 3'],
    },
    { kind: "valid", document: schemaDocument("{ type: string, minLength: 3, maxLength: 3 }") },
  ],
})
