// `schema-enum-unique`: the values of a schema's `enum` are distinct (JSON Schema Validation `enum`: "Elements in the
// array SHOULD be unique"; equality as JSON values).

import { equal } from "@api-spec/jv"
import { defineNativeRule } from "../../catalog/define.ts"
import { notUnique } from "../../catalog/messages.ts"
import { schemaDocument, schemaKinds } from "../support/schema.ts"

export const schemaEnumUnique = defineNativeRule({
  id: "schema-enum-unique",
  category: "spec",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "The values of a schema's enum are distinct",
  rule: {
    kinds: schemaKinds((schema, _node, ctx) => {
      const values = schema["enum"]
      if (!Array.isArray(values)) return
      for (const [index, value] of values.entries())
        if (values.slice(0, index).some((earlier) => equal(earlier, value)))
          ctx.report({ message: notUnique("Enum value", value), path: ["enum", index] })
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: schemaDocument("{ type: string, enum: [a, b, a] }"),
      messages: ['Enum value "a" is not unique'],
    },
    { kind: "valid", document: schemaDocument("{ type: string, enum: [a, b] }") },
  ],
})
