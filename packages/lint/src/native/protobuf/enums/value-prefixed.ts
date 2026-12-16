// `enum-value-prefixed`: every value of an enum starts with the enum's name in UPPER_SNAKE_CASE and an underscore
// (`PetKind` → `PET_KIND_DOG`), since values share the namespace of the enclosing scope (style guide, "Enums").

import { defineNativeRule } from "../../catalog/define.ts"
import { titleOf } from "../model.ts"
import { valueNames, valuePrefix } from "./prefix.ts"

export const enumValuePrefixed = defineNativeRule({
  id: "enum-value-prefixed",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Enum values start with the enum name in UPPER_SNAKE_CASE",
  rule: {
    messages: { unprefixed: 'Enum value "{value}" is not prefixed with "{prefix}_"' },
    kinds: ["proto:Enum"],
    visit(node, ctx) {
      const prefix = valuePrefix(titleOf(node))
      for (const value of valueNames(node))
        if (!value.startsWith(`${prefix}_`))
          ctx.report({ message: ctx.message("unprefixed", { value, prefix }), path: ["values", value] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n  DOG = 1;\n}\n',
      messages: ['Enum value "DOG" is not prefixed with "PET_KIND_"'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n  PET_KIND_DOG = 1;\n}\n',
    },
  ],
})
