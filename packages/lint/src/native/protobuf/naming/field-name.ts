// `field-name-snake`: field names, map and oneof member fields included, are lower_snake_case (style guide, "Message and field names").

import { defineNativeRule } from "../../catalog/define.ts"
import { caseVisitor, keyOf, messageOf } from "./case-check.ts"

export const fieldNameSnake = defineNativeRule({
  id: "field-name-snake",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Field names are lower_snake_case",
  rule: {
    messages: { casing: 'Field "{message}.{name}" is not lower_snake_case' },
    kinds: ["proto:Field"],
    visit: caseVisitor("snake", keyOf, messageOf),
  },
  examples: [
    {
      kind: "invalid",
      document: 'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Pet {\n  string petName = 1;\n}\n',
      messages: ['Field "Pet.petName" is not lower_snake_case'],
    },
    { kind: "valid", document: 'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Pet {\n  string pet_name = 1;\n}\n' },
  ],
})
