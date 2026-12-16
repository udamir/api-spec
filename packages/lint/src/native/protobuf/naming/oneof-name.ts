// `oneof-name-snake`: oneof names are lower_snake_case like field names (style guide, "Oneof names").

import { defineNativeRule } from "../../catalog/define.ts"
import { caseVisitor, keyOf } from "./case-check.ts"

export const oneofNameSnake = defineNativeRule({
  id: "oneof-name-snake",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Oneof names are lower_snake_case",
  rule: {
    messages: { casing: 'Oneof "{name}" is not lower_snake_case' },
    kinds: ["proto:Oneof"],
    visit: caseVisitor("snake", keyOf),
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Pet {\n  oneof Kind {\n    string dog = 1;\n    string cat = 2;\n  }\n}\n',
      messages: ['Oneof "Kind" is not lower_snake_case'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Pet {\n  oneof kind {\n    string dog = 1;\n    string cat = 2;\n  }\n}\n',
    },
  ],
})
