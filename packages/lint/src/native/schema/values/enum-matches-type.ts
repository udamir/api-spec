// `schema-enum-matches-type`: every `enum` value of a schema with `type` is of that type (a value of another type can
// never be valid: the instance must be equal to an enum value and of the declared type).

import { defineNativeRule } from "../../catalog/define.ts"
import { quote, quoteList } from "../../catalog/messages.ts"
import { declaredTypes, jsonType, schemaDocument, schemaKinds, typeAllows } from "../support/schema.ts"

export const schemaEnumMatchesType = defineNativeRule({
  id: "schema-enum-matches-type",
  category: "spec",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "Every enum value of a schema is of the schema's type",
  rule: {
    messages: { mismatch: "Enum value {value} is not of type {type}" },
    kinds: schemaKinds((schema, _node, ctx) => {
      const types = declaredTypes(schema)
      const values = schema["enum"]
      if (types === undefined || !Array.isArray(values)) return
      for (const [index, value] of values.entries())
        if (!typeAllows(types, jsonType(value)))
          ctx.report({
            message: ctx.message("mismatch", { value: quote(value), type: quoteList([...types]) }),
            path: ["enum", index],
          })
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ type: string, enum: [a, 1] }"),
      messages: ['Enum value 1 is not of type "string"'],
    },
    { kind: "valid", document: schemaDocument("{ type: number, enum: [1, 1.5] }") },
  ],
})
