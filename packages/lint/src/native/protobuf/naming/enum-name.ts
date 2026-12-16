// `enum-name-pascal`: enum type names are PascalCase (style guide, "Enums").

import { defineNativeRule } from "../../catalog/define.ts"
import { titleOf } from "../model.ts"
import { caseVisitor } from "./case-check.ts"

export const enumNamePascal = defineNativeRule({
  id: "enum-name-pascal",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Enum names are PascalCase",
  rule: {
    messages: { casing: 'Enum "{name}" is not PascalCase' },
    kinds: ["proto:Enum"],
    visit: caseVisitor("pascal", titleOf),
  },
  examples: [
    {
      kind: "invalid",
      document: 'syntax = "proto3";\n\npackage pets.v1;\n\nenum pet_kind {\n  PET_KIND_UNSPECIFIED = 0;\n}\n',
      messages: ['Enum "pet_kind" is not PascalCase'],
    },
    {
      kind: "valid",
      document: 'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n}\n',
    },
  ],
})
