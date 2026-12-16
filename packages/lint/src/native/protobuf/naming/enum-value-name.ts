// `enum-value-upper-snake`: enum value names are UPPER_SNAKE_CASE (style guide, "Enums").

import { defineNativeRule } from "../../catalog/define.ts"
import { caseVisitor, keyOf } from "./case-check.ts"

export const enumValueUpperSnake = defineNativeRule({
  id: "enum-value-upper-snake",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Enum value names are UPPER_SNAKE_CASE",
  rule: {
    messages: { casing: 'Enum value "{name}" is not UPPER_SNAKE_CASE' },
    kinds: ["proto:EnumValue"],
    visit: caseVisitor("upper-snake", keyOf),
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n  PetKindDog = 1;\n}\n',
      messages: ['Enum value "PetKindDog" is not UPPER_SNAKE_CASE'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n  PET_KIND_DOG = 1;\n}\n',
    },
  ],
})
